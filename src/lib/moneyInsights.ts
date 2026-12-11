/**
 * «Куда ушли» и «Где сэкономить» в отчётах «Денег» — по правилам, без ИИ:
 * мгновенно и одинаково на сервере и в тестах. Суммы — в основной валюте,
 * в минорных единицах (копейки).
 */

export interface SpendPart {
  op_id: string;
  category_id: string | null;
  base_minor: number;
  payee: string | null;
  need: boolean | null;
}

export interface PriceDeal {
  name: string;
  /** Где брали последний раз и почём (за штуку или кг/л). */
  last_payee: string;
  last_price: number;
  /** Где было дешевле всего. */
  cheap_payee: string;
  cheap_price: number;
  currency: string;
}

export interface SavingCard {
  kind: 'frequent' | 'need' | 'above' | 'subs' | 'cheaper';
  title: string;
  /** Короткое пояснение с цифрами; суммы клиент форматирует сам из amount/save. */
  count?: number;
  amount_minor: number;
  /** Сколько реально сберечь (оценка); null — справочно. */
  save_minor: number | null;
  avg_minor?: number;
  category_id?: string | null;
  payee?: string;
  deal?: PriceDeal;
  subs?: number;
}

export interface Insights {
  spend: number;
  prev: number;
  /** Изменение к прошлому периоду, %; не с чем сравнить — null. */
  change: number | null;
  /** Главная причина роста: категория с самым большим приростом. */
  reason: { category_id: string | null; name: string; delta_minor: number } | null;
  need_no: number;
  cards: SavingCard[];
  /** ≈ сколько можно было сберечь по карточкам с оценкой. */
  save_total: number;
}

/** Мелкая трата — дешевле этого в основной валюте (≈ 1 500 ₽). */
export const SMALL_MINOR = 150_000;
const FREQUENT = 5;

const sum = (l: { base_minor: number }[]) => l.reduce((s, x) => s + x.base_minor, 0);
const norm = (s: string) => s.trim().toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ');

export function buildInsights(input: {
  cur: SpendPart[];
  prev: SpendPart[];
  /** Траты за предыдущие месяцы для «выше обычного» и сколько их. */
  history: SpendPart[];
  historyMonths: number;
  names: Map<string | null, string>;
  /** Регулярные списания, в месяц. */
  subscriptions: { payee: string; monthly_minor: number }[];
  deals: PriceDeal[];
}): Insights {
  const { cur, prev, history, historyMonths, names } = input;
  const spend = sum(cur);
  const prevSpend = sum(prev);
  const byCat = (l: SpendPart[]) => {
    const m = new Map<string | null, number>();
    for (const p of l) m.set(p.category_id, (m.get(p.category_id) ?? 0) + p.base_minor);
    return m;
  };
  const nowCat = byCat(cur);
  const prevCat = byCat(prev);
  const name = (id: string | null) => (id ? (names.get(id) ?? 'Категория') : 'Без категории');

  let reason: Insights['reason'] = null;
  if (prevSpend > 0 && spend > prevSpend) {
    for (const [id, v] of nowCat) {
      const delta = v - (prevCat.get(id) ?? 0);
      if (delta > 0 && (!reason || delta > reason.delta_minor)) reason = { category_id: id, name: name(id), delta_minor: delta };
    }
  }

  const cards: SavingCard[] = [];

  // Частые мелкие: одно место, много раз, понемногу — кофе, перекусы, такси.
  const byPayee = new Map<string, { title: string; ops: Set<string>; sum: number }>();
  for (const p of cur) {
    if (!p.payee?.trim()) continue;
    const k = norm(p.payee);
    const e = byPayee.get(k) ?? { title: p.payee.trim(), ops: new Set<string>(), sum: 0 };
    e.ops.add(p.op_id);
    e.sum += p.base_minor;
    byPayee.set(k, e);
  }
  for (const e of byPayee.values()) {
    const avg = Math.round(e.sum / e.ops.size);
    if (e.ops.size >= FREQUENT && avg <= SMALL_MINOR) cards.push({ kind: 'frequent', title: e.title, count: e.ops.size, amount_minor: e.sum, avg_minor: avg, save_minor: Math.round(e.sum / 2), payee: e.title });
  }

  const needNo = sum(cur.filter((p) => p.need === false));
  if (needNo > 0) cards.push({ kind: 'need', title: '«Можно было без»', amount_minor: needNo, save_minor: needNo });

  // Выше своего обычного: категория больше среднего за прошлые месяцы на четверть и заметно в общих тратах.
  if (historyMonths > 0) {
    const hist = byCat(history);
    for (const [id, v] of nowCat) {
      const avg = (hist.get(id) ?? 0) / historyMonths;
      if (avg > 0 && v >= avg * 1.25 && v - avg >= spend * 0.05) {
        cards.push({ kind: 'above', title: name(id), category_id: id, amount_minor: v, avg_minor: Math.round(avg), save_minor: Math.round(v - avg) });
      }
    }
  }

  const subs = input.subscriptions.reduce((s, x) => s + x.monthly_minor, 0);
  if (subs > 0) cards.push({ kind: 'subs', title: 'Подписки и регулярные платежи', amount_minor: subs, save_minor: null, subs: input.subscriptions.length });

  for (const deal of input.deals.slice(0, 3)) cards.push({ kind: 'cheaper', title: deal.name, amount_minor: deal.last_price, save_minor: null, deal });

  // Сначала то, где больше можно сберечь; справочное — в конце.
  cards.sort((a, b) => (b.save_minor ?? -1) - (a.save_minor ?? -1));
  // Карточки могут пересекаться (кофе бывает и «можно было без») — это оценка сверху, не больше всех трат.
  const save_total = Math.min(spend, cards.reduce((t, c) => t + (c.save_minor ?? 0), 0));

  return {
    spend,
    prev: prevSpend,
    change: prevSpend > 0 ? Math.round(((spend - prevSpend) / prevSpend) * 100) : null,
    reason,
    need_no: needNo,
    cards,
    save_total,
  };
}

/** Регулярный платёж → в месяц. */
export function monthly(amount: number, unit: 'week' | 'month' | 'year', every: number): number {
  const per = unit === 'week' ? 52 / 12 : unit === 'year' ? 1 / 12 : 1;
  return Math.round((amount * per) / Math.max(1, every));
}

/**
 * Где дешевле: по каждому товару — последняя покупка против самой дешёвой в
 * другом магазине за полтора года; разница от 15%.
 */
export function priceDeals(rows: { norm_name: string; name: string; payee: string | null; day: string; currency: string; unit_price: number; unit: string | null }[]): PriceDeal[] {
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (!r.norm_name || !r.payee?.trim() || r.unit_price <= 0) continue;
    const k = `${r.norm_name}|${r.currency}|${r.unit === 'кг' || r.unit === 'л' ? r.unit : 'шт'}`;
    const l = groups.get(k) ?? [];
    l.push(r);
    groups.set(k, l);
  }
  const out: (PriceDeal & { gap: number })[] = [];
  for (const l of groups.values()) {
    l.sort((a, b) => a.day.localeCompare(b.day));
    const last = l[l.length - 1];
    const others = l.filter((r) => norm(r.payee!) !== norm(last.payee!));
    if (!others.length) continue;
    const cheap = others.reduce((m, r) => (r.unit_price < m.unit_price ? r : m));
    const gap = (last.unit_price - cheap.unit_price) / last.unit_price;
    if (gap >= 0.15) out.push({ name: last.name, last_payee: last.payee!.trim(), last_price: last.unit_price, cheap_payee: cheap.payee!.trim(), cheap_price: cheap.unit_price, currency: last.currency, gap });
  }
  return out.sort((a, b) => b.gap - a.gap).map(({ gap: _gap, ...d }) => d);
}

/** Средняя трата по дням недели (0 — вс … 6 — сб) из суммы по дням. */
export function weekdayAverage(days: { day: string; spend: number }[]): number[] {
  const tot = Array(7).fill(0) as number[];
  const cnt = Array(7).fill(0) as number[];
  for (const d of days) {
    const w = new Date(`${d.day}T12:00:00Z`).getUTCDay();
    tot[w] += d.spend;
    cnt[w]++;
  }
  return tot.map((t, i) => (cnt[i] ? Math.round(t / cnt[i]) : 0));
}
