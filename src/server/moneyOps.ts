import { randomUUID } from 'node:crypto';
import { isCurrency } from '@/lib/currencies';
import { normItem, OP_KINDS, type OpKind } from '@/lib/money';
import { DAY_RE, HttpError, text, type Ctx } from './http';
import { readMoneySettings, visibleAccount } from './moneyStore';

/**
 * Проверка и запись операций «Денег» — общие для ручного ввода, импорта,
 * регулярных платежей, долгов и SMS.
 */

/** Сумма в минимальных единицах: целое > 0 (или ≥ 0, если zero). */
export function minor(v: unknown, field: string, zero = false): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0 || (!zero && n === 0)) throw new HttpError(400, `Неверная сумма: «${field}».`);
  return n;
}

export function signedMinor(v: unknown, field: string): number {
  const n = Number(v ?? 0);
  if (!Number.isSafeInteger(n)) throw new HttpError(400, `Неверная сумма: «${field}».`);
  return n;
}

export function currencyCode(v: unknown): string {
  if (!isCurrency(v)) throw new HttpError(400, 'Неизвестная валюта.');
  return v;
}

export function currencyList(v: unknown): string[] {
  if (!Array.isArray(v) || v.length > 60) throw new HttpError(400, 'Неверный список валют.');
  return [...new Set(v.map(currencyCode))];
}

export function settingsRequired(d: Ctx['d'], userId: string) {
  const s = readMoneySettings(d, userId);
  if (!s) throw new HttpError(409, 'Сначала выберите валюты.');
  return s;
}

/** Своя категория нужного вида — её id, иначе null. */
export function ownCategory(d: Ctx['d'], userId: string, id: unknown, kind: 'expense' | 'income'): string | null {
  if (id === null || id === undefined || id === '') return null;
  const row = d.prepare('select id from money_categories where id = ? and user_id = ? and kind = ?').get(id, userId, kind) as { id: string } | undefined;
  if (!row) throw new HttpError(400, 'Нет такой категории.');
  return row.id;
}

/** Валюту стали использовать — добавить её в список человека. */
export function rememberCurrency(d: Ctx['d'], userId: string, code: string) {
  const s = readMoneySettings(d, userId);
  if (s && code !== s.base_currency && !s.currencies.includes(code)) {
    d.prepare('update money_settings set currencies = ? where user_id = ?').run(JSON.stringify([...s.currencies, code]), userId);
  }
}

export interface ItemIn {
  name: string;
  qty: number;
  unit: string | null;
  price_minor: number | null;
  total_minor: number;
  category_id: string | null;
}

export function items(d: Ctx['d'], userId: string, v: unknown): ItemIn[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 300) throw new HttpError(400, 'Неверный список позиций.');
  return v.map((raw) => {
    const it = (raw ?? {}) as Record<string, unknown>;
    const qty = it.qty === undefined || it.qty === null || it.qty === '' ? 1 : Number(it.qty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 100000) throw new HttpError(400, 'Неверное количество в позиции.');
    return {
      name: text(it.name, 200, 'Позиция') as string,
      qty,
      unit: text(it.unit, 10, 'Единица', true),
      price_minor: it.price_minor === undefined || it.price_minor === null ? null : minor(it.price_minor, 'Цена', true),
      total_minor: minor(it.total_minor, 'Сумма позиции', true),
      category_id: ownCategory(d, userId, it.category_id, 'expense'),
    };
  });
}

/**
 * Трата на несколько категорий: [{category_id, amount_minor}], от двух частей,
 * в сумме — вся трата (в валюте счёта или в валюте покупки). Части с одной
 * категорией складываются, крупная — первой. Одна категория — null.
 * keep — чужие категории, которые уже были в частях (семейная операция).
 */
export function splitsOf(d: Ctx['d'], userId: string, v: unknown, totals: (number | null)[], keep: string[] = []): { category_id: string; amount_minor: number }[] | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v) || v.length > 20) throw new HttpError(400, 'Неверный список категорий.');
  const by = new Map<string, number>();
  for (const raw of v) {
    const s = (raw ?? {}) as Record<string, unknown>;
    const cat = typeof s.category_id === 'string' && keep.includes(s.category_id) ? s.category_id : ownCategory(d, userId, s.category_id, 'expense');
    if (!cat) throw new HttpError(400, 'У каждой части нужна категория.');
    by.set(cat, (by.get(cat) ?? 0) + minor(s.amount_minor, 'Сумма категории'));
  }
  if (by.size < 2) return null;
  const list = [...by].map(([category_id, amount_minor]) => ({ category_id, amount_minor })).sort((a, b) => b.amount_minor - a.amount_minor);
  const sum = list.reduce((s, x) => s + x.amount_minor, 0);
  if (!totals.some((t) => t === sum)) throw new HttpError(400, 'Суммы по категориям не сходятся с суммой траты.');
  return list;
}

/** «Нужно / можно было без»: true → 1, false → 0, иначе null. */
export const needOf = (v: unknown): number | null => (v === true || v === 1 ? 1 : v === false || v === 0 ? 0 : null);

/** Поля операции из тела запроса — проверенные и с валютами счетов. */
export function opFields(d: Ctx['d'], userId: string, body: Record<string, unknown>, keepCategory: string | null = null, keepSplits: string[] = []) {
  const kind = body.kind as OpKind;
  if (!OP_KINDS.includes(kind)) throw new HttpError(400, 'Неверный тип операции.');
  if (typeof body.day !== 'string' || !DAY_RE.test(body.day)) throw new HttpError(400, 'Неверная дата.');
  const acc = visibleAccount(d, userId, body.account_id);
  if (!acc) throw new HttpError(400, 'Нет такого счёта.');
  const amount = minor(body.amount_minor, 'Сумма');
  let to: { id: string; currency: string } | null = null;
  let toAmount: number | null = null;
  if (kind === 'transfer' || kind === 'exchange') {
    const t = visibleAccount(d, userId, body.to_account_id);
    if (!t) throw new HttpError(400, 'Выберите счёт, куда пришли деньги.');
    if (t.id === acc.id) throw new HttpError(400, 'Счета «откуда» и «куда» должны быть разными.');
    to = t;
    if (kind === 'transfer') {
      if (t.currency !== acc.currency) throw new HttpError(400, 'У счетов разные валюты — это обмен, а не перевод.');
      toAmount = amount;
    } else {
      if (t.currency === acc.currency) throw new HttpError(400, 'У счетов одна валюта — это перевод, а не обмен.');
      toAmount = minor(body.to_amount_minor, 'Получено');
    }
  }
  let orig: { minor: number; currency: string } | null = null;
  if ((kind === 'expense' || kind === 'income') && body.orig_currency && body.orig_currency !== acc.currency) {
    orig = { minor: minor(body.orig_amount_minor, 'Сумма в валюте покупки'), currency: currencyCode(body.orig_currency) };
  }
  const catKind = kind === 'income' ? 'income' : 'expense';
  const splits = kind === 'expense' ? splitsOf(d, userId, body.splits, [amount, orig?.minor ?? null], keepSplits) : null;
  return {
    kind,
    day: body.day,
    account_id: acc.id,
    amount_minor: amount,
    currency: acc.currency,
    to_account_id: to?.id ?? null,
    to_amount_minor: toAmount,
    to_currency: to?.currency ?? null,
    orig_amount_minor: orig?.minor ?? null,
    orig_currency: orig?.currency ?? null,
    // Семейную операцию могут править все в семье — её категория может быть
    // не своей: оставляем как есть.
    category_id: splits
      ? splits[0].category_id
      : kind === 'expense' || kind === 'income'
        ? keepCategory && body.category_id === keepCategory
          ? keepCategory
          : ownCategory(d, userId, body.category_id, catKind)
        : null,
    payee: text(body.payee, 120, 'Где', true),
    note: text(body.note, 2000, 'Заметка', true),
    splits: splits ? JSON.stringify(splits) : null,
    need: kind === 'expense' ? needOf(body.need) : null,
  };
}

export function saveItems(d: Ctx['d'], opId: string, list: ItemIn[]) {
  d.prepare('delete from money_items where op_id = ?').run(opId);
  const add = d.prepare(
    'insert into money_items (id, op_id, position, name, norm_name, qty, unit, price_minor, total_minor, category_id) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  list.forEach((it, i) => add.run(randomUUID(), opId, i, it.name, normItem(it.name) || null, it.qty, it.unit, it.price_minor, it.total_minor, it.category_id));
}

export type OpFields = ReturnType<typeof opFields>;

/** Записать проверенную операцию. extra — откуда она (source) и связи (импорт, долг). */
export function insertOp(
  d: Ctx['d'],
  userId: string,
  f: OpFields,
  extra: { source: string; import_key?: string | null; debt_id?: string | null; items?: ItemIn[] },
): string {
  const id = randomUUID();
  d.prepare(
    `insert into money_ops (id, user_id, kind, day, account_id, amount_minor, currency, to_account_id, to_amount_minor, to_currency,
       orig_amount_minor, orig_currency, category_id, payee, note, source, import_key, debt_id, splits, need)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, f.kind, f.day, f.account_id, f.amount_minor, f.currency, f.to_account_id, f.to_amount_minor, f.to_currency, f.orig_amount_minor, f.orig_currency, f.category_id, f.payee, f.note, extra.source, extra.import_key ?? null, extra.debt_id ?? null, f.splits, f.need);
  if (extra.items?.length) saveItems(d, id, extra.items);
  return id;
}

/**
 * Соединить операции в одну. mode 'sum' — сумма = сумма всех (заплатили
 * частями, две покупки в одном месте), позиции чеков — вместе; 'same' — это
 * одна и та же покупка, записанная дважды (SMS и чек): остаётся сумма main,
 * у неё берутся позиции, место и категория, которых ей не хватает. Остальные
 * операции удаляются. Можно только траты или только доходы в одной валюте.
 */
export function mergeOps(d: Ctx['d'], body: Record<string, unknown>, visible: (id: unknown) => { id: string } | undefined): { id: string } {
  const ids = Array.isArray(body.ids) ? [...new Set(body.ids.filter((x): x is string => typeof x === 'string'))] : [];
  if (ids.length < 2 || ids.length > 50) throw new HttpError(400, 'Выберите от двух операций.');
  if (typeof body.main !== 'string' || !ids.includes(body.main)) throw new HttpError(400, 'Какую операцию оставить?');
  const mode = body.mode === 'same' ? 'same' : 'sum';
  type Row = {
    id: string;
    kind: string;
    day: string;
    account_id: string;
    amount_minor: number;
    currency: string;
    orig_amount_minor: number | null;
    orig_currency: string | null;
    category_id: string | null;
    payee: string | null;
    note: string | null;
    import_key: string | null;
    debt_id: string | null;
    splits: string | null;
  };
  const get = d.prepare('select * from money_ops where id = ?');
  const rows = ids.map((id) => {
    if (!visible(id)) throw new HttpError(404, 'Операция не найдена.');
    return get.get(id) as Row;
  });
  const main = rows.find((r) => r.id === body.main)!;
  const rest = rows.filter((r) => r !== main);
  if (!(main.kind === 'expense' || main.kind === 'income') || rows.some((r) => r.kind !== main.kind)) {
    throw new HttpError(400, 'Соединить можно только траты с тратами или доходы с доходами.');
  }
  if (rows.some((r) => r.debt_id)) throw new HttpError(400, 'Операции долга соединять нельзя.');
  if (rows.some((r) => r.currency !== main.currency)) throw new HttpError(400, 'У операций разные валюты — соединить нельзя.');
  if (mode === 'same' && rows.some((r) => r.amount_minor !== main.amount_minor)) throw new HttpError(400, 'Суммы разные — это не одна покупка.');

  const amount = mode === 'sum' ? rows.reduce((s, r) => s + r.amount_minor, 0) : main.amount_minor;
  // Сумма в валюте покупки: в «сложить» — если у всех она в одной валюте; иначе не знаем.
  let orig = { minor: main.orig_amount_minor, currency: main.orig_currency };
  if (mode === 'sum') {
    const same = rows.every((r) => r.orig_currency && r.orig_currency === main.orig_currency && r.orig_amount_minor !== null);
    orig = same ? { minor: rows.reduce((s, r) => s + (r.orig_amount_minor ?? 0), 0), currency: main.orig_currency } : { minor: null, currency: null };
  }
  const firstOf = <K extends keyof Row>(k: K) => main[k] ?? rest.find((r) => r[k] !== null && r[k] !== '')?.[k] ?? null;
  const notes = [...new Set(rows.map((r) => r.note?.trim()).filter(Boolean))].join('\n') || null;

  const itemsOf = d.prepare('select id from money_items where op_id = ? order by position');
  const move = d.prepare('update money_items set op_id = ?, position = ? where id = ?');
  d.transaction(() => {
    // Позиции: «сложить» — все подряд; «одна покупка» — у main, а нет — первого чека.
    const sources = mode === 'sum' ? [main, ...rest] : [[main, ...rest].find((r) => itemsOf.all(r.id).length) ?? main];
    let pos = 0;
    for (const r of sources) for (const it of itemsOf.all(r.id) as { id: string }[]) move.run(main.id, pos++, it.id);
    d.prepare(
      `update money_ops set amount_minor = ?, orig_amount_minor = ?, orig_currency = ?, category_id = ?, payee = ?, note = ?, import_key = ?, splits = ?, updated_at = datetime('now') where id = ?`,
      // Сумма сложилась — части по категориям у main больше не сходятся.
    ).run(amount, orig.minor, orig.currency, firstOf('category_id'), firstOf('payee'), notes, mode === 'same' ? firstOf('import_key') : main.import_key, mode === 'sum' ? null : main.splits, main.id);
    const del = d.prepare('delete from money_ops where id = ?');
    for (const r of rest) del.run(r.id);
  })();
  return { id: main.id };
}
