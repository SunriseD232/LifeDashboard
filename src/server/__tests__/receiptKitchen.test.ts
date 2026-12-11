import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { migrate } from '@/lib/migrations';
import { setAiTransport } from '../ai';
import { kitchen } from '../api/kitchen';
import { readFridge } from '../fridge';
import type { Ctx } from '../http';
import { productByName, readPantry, scopeOf, shoppingList } from '../kitchenStore';

function setup() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  migrate(d);
  const user = d.prepare("insert into users (id, login, password_hash) values (?, ?, 'x')");
  ['me', 'stranger'].forEach((u) => user.run(u, u));
  d.prepare("insert into money_accounts (id, user_id, name, currency) values ('acc', 'me', 'Карта', 'RUB')").run();
  d.prepare("insert into money_ops (id, user_id, kind, day, account_id, amount_minor, currency) values ('op', 'me', 'expense', '2026-12-10', 'acc', 30000, 'RUB')").run();
  const item = d.prepare("insert into money_items (id, op_id, position, name, qty, total_minor) values (?, 'op', ?, ?, ?, ?)");
  item.run('i1', 0, 'МОЛОКО 3.2% 1Л', 1, 9000);
  item.run('i2', 1, 'ХЛЕБ БОРОД.', 2, 12000);
  item.run('i3', 2, 'ПАКЕТ МАЙКА', 1, 900);
  return d;
}

const call = (d: Database.Database, userId: string, body: Record<string, unknown>) =>
  kitchen({ d, userId, method: 'POST', body, id: 'fridge', action: 'from-receipt', req: { nextUrl: new URL('http://x/') } } as unknown as Ctx) as Promise<{ added: number; crossed: string[] }>;

const AI = {
  items: [
    { name: 'МОЛОКО 3.2% 1Л', title: 'Молоко 3,2%', product: 'молоко', food: true, qty: 1, nutr: { kcal: 58, protein: 3, fat: 3.2, carbs: 4.7 }, confidence: 'high' },
    { name: 'ХЛЕБ БОРОД.', title: 'Хлеб бородинский', product: 'хлеб', food: true, qty: 2, nutr: { kcal: 210, protein: 7, fat: 1, carbs: 41 }, confidence: 'high' },
    { name: 'ПАКЕТ МАЙКА', title: 'Пакет', product: null, food: false, qty: 1, nutr: null, confidence: 'high' },
  ],
};

afterEach(() => setAiTransport(null));
process.env.MONEY_USERS = '*';

describe('один чек — в Кухню', () => {
  it('еда из записанного чека — в холодильник и «есть дома», купленное вычеркнуто из покупок', async () => {
    const d = setup();
    const list = shoppingList(d, 'me', true)!;
    const milk = productByName(d, 'me', 'молоко');
    const eggs = productByName(d, 'me', 'яйца');
    const add = d.prepare("insert into checklist_items (id, checklist_id, user_id, title, product_id) values (?, ?, 'me', ?, ?)");
    add.run('s1', list.id, 'Молоко', milk.id);
    add.run('s2', list.id, 'Яйца', eggs.id);
    // Вписан в «Чек-листах» без продукта — сверим по названию.
    add.run('s3', list.id, 'Хлеб', null);
    let prompt = '';
    setAiTransport(async (req) => {
      prompt = JSON.stringify(req);
      return JSON.stringify(AI);
    });

    const r = await call(d, 'me', { op_id: 'op' });
    expect(r.added).toBe(2);
    expect(r.crossed.sort()).toEqual(['Молоко', 'Хлеб']);
    // Тот же чек второй раз — ничего не добавляет.
    expect(await call(d, 'me', { op_id: 'op' })).toEqual({ added: 0, crossed: [] });
    expect(prompt).toContain('ХЛЕБ БОРОД. × 2');
    expect(readFridge(d, scopeOf(d, 'me')).map((f) => [f.title, f.qty, f.bought])).toEqual([
      ['Молоко 3,2%', 1, '2026-12-10'],
      ['Хлеб бородинский', 2, '2026-12-10'],
    ]);
    expect(readPantry(d, scopeOf(d, 'me'))).toEqual(expect.arrayContaining([milk.id]));
    expect(d.prepare('select id, done from checklist_items order by id').all()).toEqual([
      { id: 's1', done: 1 },
      { id: 's2', done: 0 },
      { id: 's3', done: 1 },
    ]);
  });

  it('без доступа к «Деньгам» чек не прочитать', async () => {
    const d = setup();
    setAiTransport(async () => JSON.stringify(AI));
    process.env.MONEY_USERS = 'stranger';
    await expect(call(d, 'me', { op_id: 'op' })).rejects.toThrow(/не найден/);
    process.env.MONEY_USERS = '*';
  });

  it('чужой чек не прочитать', async () => {
    const d = setup();
    setAiTransport(async () => JSON.stringify(AI));
    await expect(call(d, 'stranger', { op_id: 'op' })).rejects.toThrow(/не найден/);
  });
});
