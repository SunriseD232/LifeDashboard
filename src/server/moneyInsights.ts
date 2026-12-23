import type Database from 'better-sqlite3';
import { buildInsights, monthly, priceDeals, weekdayAverage, type SpendPart } from '@/lib/moneyInsights';
import { periodRange, unitPrice, type Period } from '@/lib/moneyReport';
import { readRecurring } from './moneyPlans';
import { flow, readBudgets, type Scope } from './moneyReport';
import { readCategories, readItemPrices, readMoneySettings } from './moneyStore';

/**
 * Отчёты «Денег» для людей: вывод «куда ушли», карточки «где сэкономить»,
 * полоска бюджета и календарь трат по дням (src/lib/moneyInsights.ts — правила).
 */

type DB = Database.Database;

function partsOf(f: ReturnType<typeof flow>, from: string, to: string): SpendPart[] {
  return f.parts
    .filter((p) => {
      const day = f.ops.get(p.op_id)!.day;
      return day >= from && day <= to;
    })
    .map((p) => {
      const o = f.ops.get(p.op_id)!;
      return { op_id: p.op_id, category_id: p.category_id, base_minor: p.base_minor, payee: o.payee, need: o.need };
    });
}

export function insights(d: DB, userId: string, period: Period, anchor: string, scope: Scope, today: string) {
  const cur = periodRange(period, anchor);
  const prev = periodRange(period, anchor, -1);
  // «Выше обычного» — против трёх полных месяцев до текущего (для года и дня — не считаем).
  const months = period === 'month' || period === 'week' ? [-3, -2, -1].map((n) => periodRange('month', cur.from, n)) : [];
  const from = [prev.from, ...months.map((m) => m.from)].sort()[0];
  const f = flow(d, userId, from, cur.to, scope);
  const names = new Map<string | null, string>(readCategories(d, userId).map((c) => [c.id, c.name]));
  const hist = months.flatMap((m) => partsOf(f, m.from, m.to));
  // Неделя против среднего месяца — переводим месяц в неделю.
  const histScale = period === 'week' ? 7 / 30.4 : 1;

  const base = readMoneySettings(d, userId)?.base_currency ?? '';
  // Подписки — только в основной валюте: складывать рубли с долларами нельзя.
  const subs = readRecurring(d, userId)
    .filter((r) => r.active && r.kind === 'expense' && r.currency === base && (scope === 'all' || (scope === 'family' ? r.shared : !r.shared)))
    .map((r) => ({ payee: r.payee, monthly_minor: monthly(r.amount_minor, r.unit, r.every) }));
  const deals = priceDeals(readItemPrices(d, userId).map((r) => ({ ...r, unit_price: unitPrice(r) })));

  const out = buildInsights({
    cur: partsOf(f, cur.from, cur.to),
    prev: partsOf(f, prev.from, prev.to),
    history: hist.map((p) => ({ ...p, base_minor: Math.round(p.base_minor * histScale) })),
    historyMonths: months.length,
    names,
    subscriptions: subs,
    deals,
  });

  // Бюджет — за месяц: сколько потрачено в категориях с лимитом и какая доля месяца прошла.
  let budget: { limit: number; spent: number; elapsed: number } | null = null;
  if (period === 'month') {
    const limits = readBudgets(d, userId).filter((b) => b.limit_minor > 0);
    if (limits.length) {
      const ids = new Set(limits.map((b) => b.category_id));
      const days = Number(cur.to.slice(8));
      const elapsed = today < cur.from ? 0 : today > cur.to ? 1 : Number(today.slice(8)) / days;
      budget = {
        limit: limits.reduce((s, b) => s + b.limit_minor, 0),
        spent: partsOf(f, cur.from, cur.to).filter((p) => p.category_id && ids.has(p.category_id)).reduce((s, p) => s + p.base_minor, 0),
        elapsed: Math.round(elapsed * 100) / 100,
      };
    }
  }
  return { ...out, budget };
}

/** Траты по дням за всё время по сегодня — для сетки «Траты» на Главной. Только дни с тратами. */
export function spendDays(d: DB, userId: string, scope: Scope, today: string): { day: string; spend: number }[] {
  const f = flow(d, userId, '0000-01-01', today, scope);
  const byDay = new Map<string, number>();
  for (const p of f.parts) {
    const day = f.ops.get(p.op_id)!.day;
    byDay.set(day, (byDay.get(day) ?? 0) + p.base_minor);
  }
  return [...byDay].filter(([, spend]) => spend > 0).map(([day, spend]) => ({ day, spend })).sort((a, b) => a.day.localeCompare(b.day));
}

/** Траты по дням месяца и средняя трата по дню недели за 8 недель до него. */
export function calendar(d: DB, userId: string, month: string, scope: Scope, today: string) {
  const m = periodRange('month', `${month}-01`);
  const from = periodRange('day', m.from, -56).from;
  const f = flow(d, userId, from, m.to, scope);
  const byDay = new Map<string, number>();
  for (const p of f.parts) {
    const day = f.ops.get(p.op_id)!.day;
    byDay.set(day, (byDay.get(day) ?? 0) + p.base_minor);
  }
  const all: { day: string; spend: number }[] = [];
  for (let i = 0; ; i++) {
    const day = periodRange('day', from, i).from;
    if (day > m.to || day > today) break;
    all.push({ day, spend: byDay.get(day) ?? 0 });
  }
  return {
    title: m.title,
    from: m.from,
    to: m.to,
    days: all.filter((x) => x.day >= m.from),
    weekday_avg: weekdayAverage(all.filter((x) => x.day < m.from)),
  };
}
