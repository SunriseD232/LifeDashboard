import Database from 'better-sqlite3';
import type { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { migrate } from '@/lib/migrations';
import type { Ctx } from '../http';

let current: Database.Database;
vi.mock('@/lib/db', () => ({ db: () => current }));
vi.mock('next/headers', () => ({ cookies: () => ({ get: () => undefined, set: () => {} }) }));

const { money } = await import('../api/money');
const { setAiTransport } = await import('../ai');
const { resetRatesClock, setRatesTransport } = await import('../moneyRates');
const { focusTopics } = await import('../api/focus');
const { readFocus } = await import('../focusStore');
const { shortcutCreate, shortcutDelete, shortcutIncoming, shortcutStatus } = await import('../shortcut');

const req = { nextUrl: new URL('http://x/') } as unknown as NextRequest;
const T0 = Date.parse('2026-12-18T07:00:00Z');

function setup() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  migrate(d);
  d.prepare("insert into users (id, login, password_hash) values ('me', 'me@x', 'x')").run();
  current = d;
  return d;
}
const ctx = (d: Database.Database, method: string, route: [string?, string?], body: Record<string, unknown> = {}) =>
  ({ d, userId: 'me', method, body, id: route[0], action: route[1], req }) as unknown as Ctx;

let replies: string[] = [];
beforeEach(() => {
  process.env.MONEY_USERS = '*';
  process.env.AI_DAILY_LIMIT = '50';
  resetRatesClock();
  setRatesTransport(async () => ({ ok: false, text: async () => '' }));
  replies = [];
  setAiTransport(async () => replies.shift() ?? '{}');
});
afterEach(() => setAiTransport(null));

describe('Siri и «Команды»', () => {
  it('ключ: без него и с чужим — понятная ошибка; хранится хэш; отключить', async () => {
    const d = setup();
    await expect(shortcutIncoming(d, req, null, { text: 'кофе 350' })).rejects.toThrow('Нет ключа');
    await expect(shortcutIncoming(d, req, 'Bearer sc_nope', { text: 'x' })).rejects.toThrow('не подходит');
    const { token } = shortcutCreate(d, 'me');
    expect(token.startsWith('sc_')).toBe(true);
    expect(d.prepare('select count(*) n from shortcut_tokens where token_hash = ?').get(token)).toEqual({ n: 0 });
    await expect(shortcutIncoming(d, req, `Bearer ${token}`, {})).rejects.toThrow('Скажите, что записать');
    expect(shortcutStatus(d, 'me').last_used).not.toBeNull();
    shortcutDelete(d, 'me');
    await expect(shortcutIncoming(d, req, `Bearer ${token}`, { text: 'x' })).rejects.toThrow('не подходит');
  });

  it('фраза → трата и дело записаны сразу, ответ — что записал', async () => {
    const d = setup();
    await money(ctx(d, 'POST', ['onboard'], { base_currency: 'RUB', currencies: [] }));
    const { token } = shortcutCreate(d, 'me');
    replies.push(
      JSON.stringify({
        items: [
          { type: 'money', kind: 'expense', amount: 450, currency: null, account: null, category: null, payee: 'Пятёрочка', date: '2026-12-18' },
          { type: 'task', title: 'Позвонить маме', due_date: null, note: null, subtasks: [], tags: [], priority: 0 },
        ],
      }),
    );
    const answer = await shortcutIncoming(d, req, `Bearer ${token}`, { text: 'потратил 450 в пятёрочке и позвонить маме' }, T0);
    expect(answer.replace(/[\u00a0\u202f]/g, ' ')).toBe('Записал: трата 450 ₽ · Пятёрочка; дело «Позвонить маме».');
    expect(d.prepare("select amount_minor, payee from money_ops where user_id = 'me'").get()).toEqual({ amount_minor: 45000, payee: 'Пятёрочка' });
    expect(d.prepare("select title from tasks where user_id = 'me'").get()).toEqual({ title: 'Позвонить маме' });
  });

  it('«Фокус»: начинает с прошлым или названным направлением, второй раз — заканчивает', async () => {
    const d = setup();
    const { token } = shortcutCreate(d, 'me');
    const a = `Bearer ${token}`;
    focusTopics(ctx(d, 'POST', [], { title: 'Алгоритмы', unit: 'задачи' }));
    focusTopics(ctx(d, 'POST', [], { title: 'Японский', unit: 'слова' }));
    expect(await shortcutIncoming(d, req, a, { action: 'focus', text: 'японский' }, T0)).toBe('Фокус начат: Японский. Скажите ту же команду, чтобы закончить.');
    expect(await shortcutIncoming(d, req, a, { action: 'focus' }, T0 + 40 * 60_000)).toBe('Фокус закончен: 40 мин чистого времени. Итог можно дописать в приложении.');
    // Без названия — направление прошлой сессии.
    expect(await shortcutIncoming(d, req, a, { action: 'focus' }, T0 + 60 * 60_000)).toContain('Японский');
    expect(readFocus(d, 'me', T0 + 61 * 60_000).running).not.toBeNull();
  });

  it('ошибка в трате — не записано ничего (повтор не задвоит дело); счёт — последней траты', async () => {
    const d = setup();
    await money(ctx(d, 'POST', ['onboard'], { base_currency: 'RUB', currencies: [] }));
    const { token } = shortcutCreate(d, 'me');
    const a = `Bearer ${token}`;
    const task = { type: 'task', title: 'Позвонить маме', due_date: null, note: null, subtasks: [], tags: [], priority: 0 };
    const usd = { type: 'money', kind: 'expense', amount: 10, currency: 'USD', account: null, category: null, payee: 'Кофе', date: '2026-12-18' };
    replies.push(JSON.stringify({ items: [task, usd] }));
    await expect(shortcutIncoming(d, req, a, { text: 'позвонить маме и кофе 10 долларов' }, T0)).rejects.toThrow('Нет курса USD');
    expect(d.prepare("select count(*) n from tasks where user_id = 'me'").get()).toEqual({ n: 0 });

    // Второй счёт, трата с него — следующая без названного счёта идёт туда же.
    const acc = (await money(ctx(d, 'POST', ['accounts'], { name: 'Карта', currency: 'RUB', kind: 'card' }))) as { id: string };
    await money(ctx(d, 'POST', ['ops'], { kind: 'expense', day: '2026-12-17', account_id: acc.id, amount_minor: 100 }));
    replies.push(JSON.stringify({ items: [{ ...usd, amount: 450, currency: null, payee: 'Пятёрочка' }] }));
    await shortcutIncoming(d, req, a, { text: '450 пятёрочка' }, T0);
    expect(d.prepare("select account_id from money_ops where payee = 'Пятёрочка'").get()).toEqual({ account_id: acc.id });
  });
});
