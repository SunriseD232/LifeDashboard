import { describe, expect, it } from 'vitest';
import { buildInsights, monthly, priceDeals, weekdayAverage, type SpendPart } from '../moneyInsights';

const p = (op: string, cat: string | null, rub: number, payee: string | null = null, need: boolean | null = null): SpendPart => ({ op_id: op, category_id: cat, base_minor: rub * 100, payee, need });
const names = new Map<string | null, string>([
  ['food', 'Продукты'],
  ['cafe', 'Кафе'],
]);

describe('отчёт: куда ушли и где сэкономить', () => {
  it('рост и главная причина — категория с самым большим приростом', () => {
    const r = buildInsights({
      cur: [p('1', 'food', 10000), p('2', 'cafe', 9800)],
      prev: [p('3', 'food', 9500), p('4', 'cafe', 3400)],
      history: [],
      historyMonths: 0,
      names,
      subscriptions: [],
      deals: [],
    });
    expect(r.change).toBe(53);
    expect(r.reason).toEqual({ category_id: 'cafe', name: 'Кафе', delta_minor: 640000 });
  });

  it('частые мелкие траты в одном месте, «можно было без», выше обычного, подписки', () => {
    const coffee = Array.from({ length: 6 }, (_, i) => p(`c${i}`, 'cafe', 350, i % 2 ? 'Кофе Хауз' : 'кофе  хауз'));
    const r = buildInsights({
      cur: [...coffee, p('big', 'food', 20000, 'Перекрёсток'), p('n', 'food', 3000, 'Озон', false)],
      prev: [],
      history: [p('h1', 'food', 10000), p('h2', 'food', 10000), p('h3', 'food', 10000)],
      historyMonths: 3,
      names,
      subscriptions: [{ payee: 'Кино', monthly_minor: 49900 }],
      deals: [],
    });
    const frequent = r.cards.find((c) => c.kind === 'frequent')!;
    expect(frequent).toMatchObject({ count: 6, amount_minor: 210000, avg_minor: 35000, save_minor: 105000 });
    expect(r.cards.find((c) => c.kind === 'need')?.amount_minor).toBe(300000);
    // Продукты 23 000 против обычных 10 000 в месяц.
    expect(r.cards.find((c) => c.kind === 'above')).toMatchObject({ title: 'Продукты', avg_minor: 1000000, save_minor: 1300000 });
    expect(r.cards.find((c) => c.kind === 'subs')).toMatchObject({ amount_minor: 49900, subs: 1 });
    expect(r.cards.at(-1)?.save_minor).toBeNull();
    expect(r.save_total).toBeLessThanOrEqual(r.spend);
    expect(r.reason).toBeNull();
  });

  it('редкие или крупные траты — не «частые мелкие»; без данных — без карточек', () => {
    const r = buildInsights({ cur: [p('1', 'food', 2000, 'Ашан'), p('2', 'food', 2000, 'Ашан')], prev: [], history: [], historyMonths: 0, names, subscriptions: [], deals: [] });
    expect(r.cards).toEqual([]);
    expect(r.save_total).toBe(0);
  });

  it('регулярный платёж в месяц', () => {
    expect(monthly(1200, 'year', 1)).toBe(100);
    expect(monthly(300, 'week', 1)).toBe(1300);
    expect(monthly(1000, 'month', 2)).toBe(500);
  });

  it('где дешевле: последняя покупка против самой дешёвой в другом магазине, от 15%', () => {
    const row = (payee: string, day: string, price: number, norm = 'молоко') => ({ norm_name: norm, name: 'Молоко 2,5%', payee, day, currency: 'RUB', unit_price: price, unit: null });
    const deals = priceDeals([row('Пятёрочка', '2026-11-01', 8000), row('Перекрёсток', '2026-12-01', 10000), row('Ашан', '2026-12-01', 9500, 'хлеб'), row('Ашан', '2026-12-05', 9000, 'хлеб')]);
    expect(deals).toEqual([{ name: 'Молоко 2,5%', last_payee: 'Перекрёсток', last_price: 10000, cheap_payee: 'Пятёрочка', cheap_price: 8000, currency: 'RUB' }]);
  });

  it('средняя трата по дню недели', () => {
    // 2026-12-07 — понедельник.
    const avg = weekdayAverage([
      { day: '2026-12-07', spend: 100 },
      { day: '2026-11-30', spend: 300 },
      { day: '2026-12-08', spend: 50 },
    ]);
    expect(avg[1]).toBe(200);
    expect(avg[2]).toBe(50);
    expect(avg[0]).toBe(0);
  });
});
