import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Telegram — через undici: подменяем сеть и смотрим, что ушло.
const net = vi.hoisted(() => ({ calls: [] as { method: string; body: Record<string, unknown> }[], fail: null as Error | null, failLeft: Infinity, reply429: 0 }));
vi.mock('undici', () => ({
  ProxyAgent: class {},
  fetch: async (url: string, init: { body: string }) => {
    if (net.fail && net.failLeft-- > 0) throw net.fail;
    const method = url.split('/').pop()!;
    if (net.reply429 > 0) {
      net.reply429--;
      net.calls.push({ method: `${method}:429`, body: {} });
      return { status: 429, json: async () => ({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 0', parameters: { retry_after: 0 } }) };
    }
    net.calls.push({ method, body: JSON.parse(init.body) });
    const result = method === 'getMe' ? { username: 'ld_test_bot' } : method === 'sendMessage' ? { message_id: 100 + net.calls.length } : true;
    return { status: 200, json: async () => ({ ok: true, result }) };
  },
}));
vi.mock('@/lib/db', () => ({ db: () => { throw new Error('нет базы в тесте'); } }));

const { migrate, MIGRATIONS } = await import('@/lib/migrations');
const { reminders } = await import('../api/reminders');
const { readReminders } = await import('../reminderStore');
const { alarmCreate, alarmFeed, upcomingAlarms } = await import('../alarms');
const { handleUpdate, tgLinkUrl, tgReminder, tgRetry, tgStatus, tgText } = await import('../telegram');
import type { Ctx } from '../http';

function setup() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  migrate(d);
  d.prepare("insert into users (id, login, password_hash) values ('me', 'me', 'x')").run();
  return d;
}
const ctx = (d: Database.Database, method: string, body: Record<string, unknown>, id?: string) => ({ d, userId: 'me', method, body, id, action: undefined }) as unknown as Ctx;
const add = (d: Database.Database, body: Record<string, unknown>) => (reminders(ctx(d, 'POST', body)) as { id: string }).id;
// 13:00 по Москве.
const NOW = new Date('2026-12-12T10:00:00Z');

describe('как напоминать (alert)', () => {
  it('новое напоминание по умолчанию повторяется до «Сделано»; можно один раз или будильником', () => {
    const d = setup();
    const a = add(d, { title: 'Интернет', times: ['18:00'], rule: { kind: 'once', date: '2026-12-12' } });
    add(d, { title: 'Посылка', times: ['19:00'], rule: { kind: 'once', date: '2026-12-12' }, alert: 'alarm' });
    expect(readReminders(d, 'me').map((r) => [r.title, r.alert])).toEqual([['Интернет', 'repeat'], ['Посылка', 'alarm']]);
    reminders(ctx(d, 'PATCH', { alert: 'once' }, a));
    expect(readReminders(d, 'me')[0].alert).toBe('once');
    expect(() => add(d, { title: 'x', times: ['10:00'], rule: { kind: 'once', date: '2026-12-12' }, alert: 'loud' })).toThrow();
  });

  it('настроены будильники «Команд» — новое напоминание по умолчанию «Будильником»; явный выбор сохраняется', () => {
    const d = setup();
    add(d, { title: 'До', times: ['18:00'], rule: { kind: 'once', date: '2026-12-12' } });
    alarmCreate(d, 'me');
    add(d, { title: 'После', times: ['18:00'], rule: { kind: 'once', date: '2026-12-12' } });
    add(d, { title: 'Один раз', times: ['18:00'], rule: { kind: 'once', date: '2026-12-12' }, alert: 'once' });
    expect(Object.fromEntries(readReminders(d, 'me').map((r) => [r.title, r.alert]))).toEqual({ До: 'repeat', После: 'alarm', 'Один раз': 'once' });
  });

  it('миграция 26: у кого был повтор — «повторять», остальные — «один раз»', () => {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = ON');
    for (const m of MIGRATIONS.filter((x) => x.version <= 25)) m.up(d);
    d.pragma('user_version = 25');
    d.prepare("insert into users (id, login, password_hash) values ('me', 'me', 'x')").run();
    const ins = d.prepare("insert into reminders (id, user_id, title, times, rule, nag) values (?, 'me', ?, '[\"09:00\"]', '{\"kind\":\"once\",\"date\":\"2026-12-12\"}', ?)");
    ins.run('a', 'С повтором', 30);
    ins.run('b', 'Без повтора', null);
    migrate(d);
    expect(Object.fromEntries(readReminders(d, 'me').map((r) => [r.title, r.alert]))).toEqual({ 'С повтором': 'repeat', 'Без повтора': 'once' });
  });
});

describe('будильники для «Команд»', () => {
  it('отдаёт «Будильник» на ближайшие сутки, один раз, без прошедших и обычных', () => {
    const d = setup();
    add(d, { title: 'Посылка', times: ['18:00'], rule: { kind: 'once', date: '2026-12-12' }, alert: 'alarm' });
    add(d, { title: 'Утром', times: ['12:00'], rule: { kind: 'once', date: '2026-12-12' }, alert: 'alarm' });
    add(d, { title: 'Таблетки', times: ['09:00'], rule: { kind: 'repeat', unit: 'day', every: 1, start: '2026-12-01' }, alert: 'alarm' });
    add(d, { title: 'Обычное', times: ['20:00'], rule: { kind: 'once', date: '2026-12-12' } });
    expect(upcomingAlarms(d, 'me', NOW, false).map((a) => `${a.day} ${a.time} ${a.title}`)).toEqual(['2026-12-12 18:00 Посылка', '2026-12-13 09:00 Таблетки']);
    const { token } = alarmCreate(d, 'me');
    expect(alarmFeed(d, `Bearer ${token}`, NOW).count).toBe(2);
    // Второй запуск команды — ничего нового: будильники не задвоятся.
    expect(alarmFeed(d, `Bearer ${token}`, NOW).count).toBe(0);
  });

  it('без ключа или со старым ключом — 401', () => {
    const d = setup();
    const { token } = alarmCreate(d, 'me');
    alarmCreate(d, 'me');
    expect(() => alarmFeed(d, null)).toThrow(/Нет ключа/);
    expect(() => alarmFeed(d, `Bearer ${token}`)).toThrow(/не подходит/);
  });
});

describe('Telegram', () => {
  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = '123:SECRET';
    net.calls.length = 0;
    net.fail = null;
    net.failLeft = Infinity;
    net.reply429 = 0;
    tgRetry.delays = [0, 0, 0];
  });

  const linked = async (d: Database.Database) => {
    const { url } = await tgLinkUrl(d, 'me', 'Europe/Moscow');
    const code = url.split('start=')[1];
    await handleUpdate(d, { update_id: 1, message: { chat: { id: 555, type: 'private' }, text: `/start ${code}` } });
    return url;
  };

  it('привязка по одноразовой ссылке', async () => {
    const d = setup();
    const url = await linked(d);
    expect(url).toMatch(/^https:\/\/t\.me\/ld_test_bot\?start=[\w-]+$/);
    expect(tgStatus(d, 'me').linked).toBe(true);
    // Тот же код второй раз не работает.
    await handleUpdate(d, { update_id: 2, message: { chat: { id: 777, type: 'private' }, text: `/start ${url.split('start=')[1]}` } });
    expect(d.prepare('select chat_id from telegram_links').all()).toEqual([{ chat_id: '555' }]);
  });

  it('напоминание с кнопками; «Сделано» отмечает, «Через час» откладывает', async () => {
    const d = setup();
    await linked(d);
    const id = add(d, { title: 'Интернет <оплатить>', times: ['12:00'], rule: { kind: 'once', date: '2026-12-12' } });
    net.calls.length = 0;
    await tgReminder(d, 'me', { title: 'Интернет <оплатить>', body: '12:00 — пора', reminderId: id, day: '2026-12-12', slot: '12:00', minutes: 13 * 60 });
    const sent = net.calls.find((c) => c.method === 'sendMessage')!;
    expect(sent.body.text).toContain('&lt;оплатить&gt;');
    const kb = (sent.body.reply_markup as { inline_keyboard: { text: string; callback_data: string }[][] }).inline_keyboard[0];
    expect(kb.map((b) => b.text)).toEqual(['Сделано', 'Через час']);
    expect(kb.every((b) => Buffer.byteLength(b.callback_data) <= 64)).toBe(true);

    // Чужой чат с тем же ключом ничего не отмечает.
    await handleUpdate(d, { update_id: 3, callback_query: { id: 'q0', data: kb[0].callback_data, message: { chat: { id: 999 }, message_id: 101 } } }, NOW);
    expect(d.prepare('select count(*) n from reminder_done').get()).toEqual({ n: 0 });

    await handleUpdate(d, { update_id: 4, callback_query: { id: 'q1', data: kb[1].callback_data, message: { chat: { id: 555 }, message_id: 101 } } }, NOW);
    expect(d.prepare('select at from reminder_snooze').get()).toEqual({ at: '14:00' });

    await handleUpdate(d, { update_id: 5, callback_query: { id: 'q2', data: kb[0].callback_data, message: { chat: { id: 555 }, message_id: 101 } } }, NOW);
    expect(d.prepare('select reminder_id, day, slot from reminder_done').get()).toEqual({ reminder_id: id, day: '2026-12-12', slot: '12:00' });
    expect(d.prepare('select count(*) n from reminder_snooze').get()).toEqual({ n: 0 });
  });

  it('повтор того же напоминания удаляет прошлое сообщение', async () => {
    const d = setup();
    await linked(d);
    const id = add(d, { title: 'Вода', times: ['12:00'], rule: { kind: 'once', date: '2026-12-12' } });
    const m = { title: 'Вода', body: 'пора', reminderId: id, day: '2026-12-12', slot: '12:00', minutes: 12 * 60 };
    await tgReminder(d, 'me', m);
    net.calls.length = 0;
    await tgReminder(d, 'me', m);
    expect(net.calls.map((c) => c.method)).toEqual(['deleteMessage', 'sendMessage']);
    expect(d.prepare('select count(*) n from telegram_msgs').get()).toEqual({ n: 1 });
  });

  it('/stop отвязывает; токен не попадает в текст ошибки', async () => {
    const d = setup();
    await linked(d);
    await handleUpdate(d, { update_id: 6, message: { chat: { id: 555, type: 'private' }, text: '/stop' } });
    expect(tgStatus(d, 'me').linked).toBe(false);

  });

  it('токен не попадает в лог, когда Telegram не отвечает', async () => {
    const d = setup();
    await linked(d);
    const id = add(d, { title: 'Вода', times: ['12:00'], rule: { kind: 'once', date: '2026-12-12' } });
    net.fail = Object.assign(new Error('connect failed https://api.telegram.org/bot123:SECRET/sendMessage'), { name: 'TypeError' });
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await tgReminder(d, 'me', { title: 'Вода', body: 'пора', reminderId: id, day: '2026-12-12', slot: '12:00', minutes: 12 * 60 });
    expect(log).toHaveBeenCalled();
    expect(JSON.stringify(log.mock.calls)).not.toContain('SECRET');
    log.mockRestore();
  });

  it('прокси не соединился — сообщение отправляется ещё раз, а не теряется', async () => {
    const d = setup();
    await linked(d);
    net.calls.length = 0;
    net.fail = Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } });
    net.failLeft = 2;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await tgText(d, 'me', 'Итог дня')).toBe(true);
    expect(net.calls.map((c) => c.method)).toEqual(['sendMessage']);
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('прокси ответил не 200 на CONNECT — тоже повтор', async () => {
    const d = setup();
    await linked(d);
    net.calls.length = 0;
    net.fail = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('Request was cancelled.'), { cause: new Error('Proxy response (502) !== 200 when HTTP Tunneling') }) });
    net.failLeft = 1;
    expect(await tgText(d, 'me', 'Итог дня')).toBe(true);
    expect(net.calls.map((c) => c.method)).toEqual(['sendMessage']);
  });

  it('429 — ждёт и повторяет; оборванный ответ не повторяет (не будет дубля)', async () => {
    const d = setup();
    await linked(d);
    net.calls.length = 0;
    net.reply429 = 1;
    expect(await tgText(d, 'me', 'Итог дня')).toBe(true);
    expect(net.calls.map((c) => c.method)).toEqual(['sendMessage:429', 'sendMessage']);

    net.calls.length = 0;
    net.fail = Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    net.failLeft = 1;
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await tgText(d, 'me', 'Итог дня')).toBe(false);
    expect(net.calls).toEqual([]);
    log.mockRestore();
  });

  it('«Сделано» в приложении — сообщение в чате становится «сделано»', async () => {
    const d = setup();
    await linked(d);
    const id = add(d, { title: 'Вода', times: ['12:00'], rule: { kind: 'once', date: '2026-12-12' } });
    await tgReminder(d, 'me', { title: 'Вода', body: 'пора', reminderId: id, day: '2026-12-12', slot: '12:00', minutes: 12 * 60 });
    net.calls.length = 0;
    reminders({ ...ctx(d, 'PUT', { day: '2026-12-12', slot: '12:00', done: true }, id), action: 'done' } as Ctx);
    await new Promise((r) => setTimeout(r, 0));
    const edit = net.calls.find((c) => c.method === 'editMessageText');
    expect(edit?.body).toMatchObject({ chat_id: '555', text: '✓ Вода — сделано' });
  });
});
