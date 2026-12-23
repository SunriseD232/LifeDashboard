import { arrangeTiles, DEFAULT_BAR, type HubPrefs } from './hub';
import { arrange, MONEY_HREF, MOVABLE, type NavPref } from './nav';

/**
 * «Что вам нужно?» в знакомстве: человек включает разделы и ставит их по
 * порядку — а мы из этого одним разом собираем меню, плитки главной,
 * быстрые действия и нижнее меню. Потом всё можно поменять по отдельности.
 */

export interface SetupItem {
  id: string;
  label: string;
  icon: string;
  hint: string;
}

const HINTS: Record<string, string> = {
  '/tasks': 'дела и напоминания',
  '/notes': 'записи, закреплённое',
  '/lists': 'сборы: бассейн, поездка',
  '/vacations': 'дни отпуска, пауза напоминаний',
  '/kitchen': 'рецепты, покупки, холодильник',
  '/workouts': 'подходы, рекорды, план',
  '/focus': 'чистые часы учёбы, «не понимаю»',
  money: 'траты, счета, бюджеты',
};

export const MONEY_ID = 'money';

export const SETUP_ITEMS: SetupItem[] = [
  ...MOVABLE.map((s) => ({ id: s.href, label: s.label, icon: s.icon, hint: HINTS[s.href] ?? '' })),
  { id: MONEY_ID, label: 'Деньги', icon: 'wallet', hint: HINTS.money },
];

export interface SetupChoice {
  id: string;
  on: boolean;
}

/** По умолчанию: «Деньги» сразу после задач, всё включено. */
export function defaultSetup(): SetupChoice[] {
  const ids = SETUP_ITEMS.map((i) => i.id).filter((id) => id !== MONEY_ID);
  ids.splice(1, 0, MONEY_ID);
  const off = new Set(MOVABLE.filter((s) => s.defaultOff).map((s) => s.href));
  return ids.map((id) => ({ id, on: !off.has(id) }));
}

/** Чья плитка главной: выключили раздел — прячем и её. */
const TILE_OF: Record<string, string> = {
  spend: MONEY_ID,
  spendheat: MONEY_ID,
  balance: MONEY_ID,
  budget: MONEY_ID,
  recurring: MONEY_ID,
  goal: MONEY_ID,
  debts: MONEY_ID,
  rates: MONEY_ID,
  soon: '/tasks',
  shopping: '/kitchen',
  cook: '/kitchen',
  gym: '/workouts',
  gymheat: '/workouts',
  focus: '/focus',
  focusheat: '/focus',
  pinned: '/notes',
  lists: '/lists',
};

/** Чьё быстрое действие. */
const SHORTCUT_OF: Record<string, string> = {
  op: MONEY_ID,
  receipt: MONEY_ID,
  report: MONEY_ID,
  ops: MONEY_ID,
  task: '/tasks',
  buy: '/kitchen',
  cook: '/kitchen',
  gym: '/workouts',
  note: '/notes',
  list: '/lists',
};

/** Какая кнопка нижнего меню у раздела (у отпусков её нет). */
const BAR_OF: Record<string, string> = {
  '/tasks': 'tasks',
  '/notes': 'notes',
  '/lists': 'lists',
  '/kitchen': 'kitchen',
  '/workouts': 'workouts',
  [MONEY_ID]: 'money',
};

export function applySetup(choices: SetupChoice[], hub: HubPrefs): { nav: NavPref[]; hub: HubPrefs } {
  const on = new Map(choices.map((c) => [c.id, c.on]));
  const rank = new Map(choices.map((c, i) => [c.id, i]));
  const off = (section: string | undefined) => !!section && on.get(section) === false;

  // «Деньги» — на выбранном месте (их видимость — hub.noMoney ниже).
  const nav: NavPref[] = choices.map((c) => (c.id === MONEY_ID ? { href: MONEY_HREF } : { href: c.id, hidden: !c.on }));

  // Плитки — в порядке разделов («Сегодня» — первой), чужие выключенным — спрятаны.
  const tiles = arrangeTiles(hub, true)
    .map((t, i) => ({ t, i, r: t.id === 'today' ? -1 : (rank.get(TILE_OF[t.id] ?? '') ?? choices.length) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map(({ t }) => ({ id: t.id, size: t.size, hidden: off(TILE_OF[t.id]) || t.hidden }));

  // Нижнее меню: Главная, два первых включённых раздела, Настройки.
  const picks = choices.filter((c) => c.on && BAR_OF[c.id]).map((c) => BAR_OF[c.id]);
  const spare = ['tasks', 'notes', 'kitchen'].filter((x) => !picks.includes(x));
  const [a, b] = [...picks, ...spare];
  const bar = a && b ? ['home', a, b, 'settings'] : DEFAULT_BAR;

  const hidden = Object.entries(SHORTCUT_OF)
    .filter(([, s]) => off(s))
    .map(([id]) => id);

  return { nav, hub: { ...hub, tiles, bar, off: hidden, pins: hub.pins.filter((p) => !hidden.includes(p)), noMoney: off(MONEY_ID) } };
}

/** Отметка в tour_seen: «Что вам нужно?» уже показали (при знакомстве или всем после выхода). */
export const SETUP_SEEN = 'setup';

/**
 * Выбор, как сейчас: у тех, кто уже пользуется, — их порядок и скрытое
 * (у «Денег» своего места в меню нет — ставим вторыми).
 */
export function setupFrom(nav: NavPref[] | null, hub: HubPrefs): SetupChoice[] {
  const a = arrange(nav);
  const list = a.all.map((s) => ({ id: s.href, on: !s.hidden }));
  // Своё место «Денег» в меню; без своего порядка — вторыми, как в знакомстве.
  list.splice(nav ? a.moneyAll : Math.min(1, list.length), 0, { id: MONEY_ID, on: !hub.noMoney });
  return list;
}

export const sameSetup = (a: SetupChoice[], b: SetupChoice[]) => a.length === b.length && a.every((c, i) => c.id === b[i].id && c.on === b[i].on);
