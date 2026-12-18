import Database from 'better-sqlite3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '@/lib/migrations';
import type { Ctx } from '../http';

let current: Database.Database;
vi.mock('@/lib/db', () => ({ db: () => current }));
vi.mock('next/headers', () => ({ cookies: () => ({ get: () => undefined, set: () => {} }) }));

const { money } = await import('../api/money');
const { reminders } = await import('../api/reminders');
const { tasks } = await import('../api/tasks');
const { widget } = await import('../api/widget');
const { setRatesTransport, resetRatesClock } = await import('../moneyRates');
const { widgetFeed, widgetData } = await import('../widget');

// 13:00 по Москве, 18 декабря.
const NOW = new Date('2026-12-18T10:00:00Z');
const TODAY = '2026-12-18';
// Узкие и неразрывные пробелы сумм — обычными, чтобы сравнивать текстом.
const sp = (t: string) => t.replace(/[\u00a0\u202f]/g, ' ');

function setup() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  migrate(d);
  const user = d.prepare("insert into users (id, login, password_hash) values (?, ?, 'x')");
  user.run('me', 'me@example.com');
  user.run('other', 'other@example.com');
  current = d;
  return d;
}
const ctx = (d: Database.Database, userId: string, method: string, body: Record<string, unknown> = {}, id?: string, action?: string) =>
  ({ d, userId, method, body, id, action, req: { nextUrl: new URL('http://x/') } }) as unknown as Ctx;
const call = (d: Database.Database, userId: string, method: string, path: string[], body: Record<string, unknown> = {}) =>
  money(ctx(d, userId, method, body, path[0], path[1])) as Promise<any>;
const token = (d: Database.Database, userId = 'me') => (widget(ctx(d, userId, 'POST')) as { token: string }).token;

beforeEach(() => {
  process.env.MONEY_USERS = 'me@example.com';
  resetRatesClock();
  setRatesTransport(async () => ({ ok: false, text: async () => '' }));
});

describe('ссылка для виджетов', () => {
  it('без ключа, с чужим префиксом и с отозванным ключом — ничего', () => {
    const d = setup();
    expect(widgetFeed(d, 'wg_' + 'x'.repeat(32) + '.json', NOW)).toBeNull();
    expect(widgetFeed(d, 'al_' + 'x'.repeat(32), NOW)).toBeNull();
    expect(widgetFeed(d, '../etc', NOW)).toBeNull();
    const t = token(d);
    expect(widgetFeed(d, `${t}.json`, NOW)).not.toBeNull();
    const t2 = token(d);
    expect(widgetFeed(d, `${t}.json`, NOW)).toBeNull();
    expect(widgetFeed(d, `${t2}.json`, NOW)).not.toBeNull();
    widget(ctx(d, 'me', 'DELETE'));
    expect(widgetFeed(d, `${t2}.json`, NOW)).toBeNull();
    expect((widget(ctx(d, 'me', 'GET')) as { on: boolean }).on).toBe(false);
  });

  it('в базе — хэш, отмечает, когда виджет заходил', () => {
    const d = setup();
    const t = token(d);
    expect(JSON.stringify(d.prepare('select * from widget_tokens').all())).not.toContain(t);
    expect((widget(ctx(d, 'me', 'GET')) as { last_used: string | null }).last_used).toBeNull();
    widgetFeed(d, t, NOW);
    expect((widget(ctx(d, 'me', 'GET')) as { last_used: string | null }).last_used).not.toBeNull();
  });
});

describe('данные', () => {
  it('дела: напоминания сегодня по времени, план дня первым, без выключенных, «Когда-нибудь» и чужих', () => {
    const d = setup();
    reminders(ctx(d, 'me', 'POST', { title: 'Вечером', times: ['20:00'], rule: { kind: 'once', date: TODAY } }));
    reminders(ctx(d, 'me', 'POST', { title: 'Утром', times: ['09:00'], rule: { kind: 'once', date: TODAY } }));
    const off = (reminders(ctx(d, 'me', 'POST', { title: 'Выключено', times: ['10:00'], rule: { kind: 'once', date: TODAY } })) as { id: string }).id;
    d.prepare('update reminders set enabled = 0 where id = ?').run(off);
    reminders(ctx(d, 'me', 'POST', { title: 'Завтра', times: ['10:00'], rule: { kind: 'once', date: '2026-12-19' } }));
    reminders(ctx(d, 'me', 'POST', { title: 'Вчера', times: ['10:00'], rule: { kind: 'once', date: '2026-12-17' } }));
    tasks(ctx(d, 'me', 'POST', { title: 'Входящее', priority: 1 }));
    tasks(ctx(d, 'me', 'POST', { title: 'Важное', priority: 3 }));
    tasks(ctx(d, 'me', 'POST', { title: 'В плане', priority: 0, plan: TODAY }));
    tasks(ctx(d, 'me', 'POST', { title: 'Потом', someday: true }));
    tasks(ctx(d, 'other', 'POST', { title: 'Чужое' }));

    const f = widgetFeed(d, token(d), NOW)!;
    expect(f.today).toBe(TODAY);
    expect(f.tasks.agenda.map((a) => `${a.time} ${a.title}`)).toEqual(['09:00 Утром', '20:00 Вечером']);
    expect(f.tasks.todo.map((t) => t.title)).toEqual(['В плане', 'Важное', 'Входящее']);
    expect(f.tasks.todo[0].planned).toBe(true);
    expect(f.tasks.overdue).toBe(1);
    // Готовые строки для KWGT: впереди сегодня, потом дела.
    expect(f.tasks.summary).toBe('Сегодня 2 · дел 3 · просрочено 1');
    expect(f.tasks.lines).toEqual(['09:00 Утром', '20:00 Вечером', '☀ В плане', '○ Важное', '○ Входящее']);
    expect(JSON.stringify(f)).not.toContain('Чужое');
  });

  it('деньги: последние операции с названием счёта; без доступа к «Деньгам» — null', async () => {
    const d = setup();
    await call(d, 'me', 'POST', ['onboard'], { base_currency: 'RUB', currencies: ['RUB'] });
    const acc = d.prepare("select id from money_accounts where user_id = 'me'").get() as { id: string };
    await call(d, 'me', 'POST', ['ops'], { kind: 'income', day: '2026-12-10', account_id: acc.id, amount_minor: 5000000 });
    await call(d, 'me', 'POST', ['ops'], { kind: 'expense', day: '2026-12-17', account_id: acc.id, amount_minor: 45000, payee: 'Пятёрочка' });
    const sent = (d.prepare('select count(*) as n from push_sent').get() as { n: number }).n;

    const f = widgetFeed(d, token(d), NOW)!;
    expect(f.money?.ops.map((o) => [o.day, o.kind, o.amount_minor, o.title, o.account])).toEqual([
      ['2026-12-17', 'expense', 45000, 'Пятёрочка', 'Карта'],
      ['2026-12-10', 'income', 5000000, '', 'Карта'],
    ]);
    expect(f.money?.lines.map(sp)).toEqual(['−450 ₽ · Пятёрочка', '+50 000 ₽ · Карта']);
    expect(sp(f.money?.summary ?? '')).toBe('Карта: 49 550 ₽');
    expect(f.money?.accounts.map(({ balance_text, ...a }) => ({ ...a, balance_text: sp(balance_text) }))).toEqual([{ name: 'Карта', balance_minor: 4955000, currency: 'RUB', balance_text: '49 550 ₽' }]);
    expect(f.money?.ops.map((o) => sp(o.sum))).toEqual(['−450 ₽', '+50 000 ₽']);
    // Только чтение: отметки уведомлений и будильников не трогает.
    expect((d.prepare('select count(*) as n from push_sent').get() as { n: number }).n).toBe(sent);

    // Скрыли «Деньги» на Главной — и в виджете их нет.
    d.prepare("insert into user_settings (user_id, hub) values ('me', ?) on conflict (user_id) do update set hub = excluded.hub").run(JSON.stringify({ noMoney: true }));
    expect(widgetData(d, 'me', NOW).money).toBeNull();
    d.prepare("update user_settings set hub = null where user_id = 'me'").run();
    expect(widgetData(d, 'me', NOW).money).not.toBeNull();

    expect(widgetData(d, 'other', NOW).money).toBeNull();
    process.env.MONEY_USERS = '';
    expect(widgetData(d, 'me', NOW).money).toBeNull();
  });
});
