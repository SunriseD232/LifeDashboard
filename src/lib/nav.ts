/**
 * Разделы меню и их порядок. Главная всегда первая; остальные человек
 * может переставить и скрыть (Настройки → «Разделы меню»). На телефоне в
 * нижней панели «Дашборда» — Главная и первые четыре видимых, остальное — в «Ещё».
 */

export interface Section {
  href: string;
  label: string;
  icon: string;
  /** Подпись в нижней панели телефона, если полная не влезает. */
  short?: string;
  /** По умолчанию в нижней панели телефона. */
  phone?: boolean;
  /** Заголовок группы над разделом (только в порядке по умолчанию). */
  group?: string;
  /** Новый раздел скрыт, пока человек сам его не включит («Разделы меню»). */
  defaultOff?: boolean;
}

export interface NavPref {
  href: string;
  hidden?: boolean;
}

export const HOME: Section = { href: '/', label: 'Главная', icon: 'home', phone: true };

export const MOVABLE: Section[] = [
  { href: '/tasks', label: 'Дела', icon: 'tasks', phone: true },
  { href: '/notes', label: 'Заметки', icon: 'note', phone: true },
  { href: '/lists', label: 'Чек-листы', icon: 'list' },
  { href: '/vacations', label: 'Отпуска', icon: 'suitcase' },
  { href: '/kitchen', label: 'Кухня', icon: 'pot', phone: true, group: 'Дом и спорт' },
  { href: '/workouts', label: 'Тренировки', icon: 'dumbbell', phone: true, short: 'Спорт' },
  { href: '/focus', label: 'Фокус', icon: 'timer', defaultOff: true },
];

/** Помощь — всегда в конце меню и в «Ещё». */
export const HELP: Section[] = [
  { href: '/guide', label: 'Как пользоваться', icon: 'help', group: 'Помощь' },
  { href: '/support', label: 'Поддержка', icon: 'chat' },
];

export const PHONE_SLOTS = 4;

/**
 * «Деньги» — не обычный раздел (свой вход, своё «скрыть» в настройках главной,
 * hub.noMoney), но место в общем порядке у них есть: запись { href: '/money' }
 * в том же списке. Нет записи — в конце, как было всегда.
 */
export const MONEY_HREF = '/money';

/** Вставить «Деньги» (или ничего) на их место среди видимых. */
export function withMoney<T>(visible: T[], at: number, money: T | null): T[] {
  if (!money) return visible;
  const i = Math.max(0, Math.min(at, visible.length));
  return [...visible.slice(0, i), money, ...visible.slice(i)];
}

/** Сохранённое → чистый список: только известные разделы, без повторов, новые — в конец. */
export function parseNav(raw: unknown): NavPref[] | null {
  if (!Array.isArray(raw)) return null;
  const known = new Set(MOVABLE.map((s) => s.href));
  const seen = new Set<string>();
  const out: NavPref[] = [];
  for (const x of raw) {
    const href = (x as NavPref)?.href;
    if (typeof href !== 'string' || (!known.has(href) && href !== MONEY_HREF) || seen.has(href)) continue;
    seen.add(href);
    if (href === MONEY_HREF) {
      out.push({ href });
      continue;
    }
    out.push({ href, hidden: !!(x as NavPref).hidden });
  }
  return out.length ? out : null;
}

export interface Arranged {
  /** Все переставляемые разделы по порядку, со скрытыми. */
  all: (Section & { hidden: boolean })[];
  /** Видимые по порядку (без Главной). */
  visible: Section[];
  /** Что показывать в нижней панели телефона (без Главной). */
  phone: Section[];
  /** Свой порядок — группы по умолчанию тогда не показываем. */
  custom: boolean;
  /** Место «Денег»: перед каким по счёту разделом из all и из visible. */
  moneyAll: number;
  moneyAt: number;
}

export function arrange(pref: NavPref[] | null | undefined): Arranged {
  const p = parseNav(pref);
  if (!p) {
    const all = MOVABLE.map((s) => ({ ...s, hidden: !!s.defaultOff }));
    const visible = MOVABLE.filter((s) => !s.defaultOff);
    // «Деньги» — сразу после видимых, перед выключенными по умолчанию (иначе первое «выше» в редакторе ничего не сдвинет в меню).
    return { all, visible, phone: visible.filter((s) => s.phone), custom: false, moneyAll: visible.length, moneyAt: visible.length };
  }
  const byHref = new Map(MOVABLE.map((s) => [s.href, s]));
  const listed = new Set(p.map((x) => x.href));
  const mi = p.findIndex((x) => x.href === MONEY_HREF);
  const moneyAll = mi < 0 ? -1 : p.slice(0, mi).length;
  const all = [...p.filter((x) => x.href !== MONEY_HREF).map((x) => ({ ...byHref.get(x.href)!, hidden: !!x.hidden })), ...MOVABLE.filter((s) => !listed.has(s.href)).map((s) => ({ ...s, hidden: !!s.defaultOff }))];
  const visible = all.filter((s) => !s.hidden);
  // Своего места нет — после сохранённых, перед добавленными позже.
  const mAll = moneyAll < 0 ? p.length : moneyAll;
  return { all, visible, phone: visible.slice(0, PHONE_SLOTS), custom: true, moneyAll: mAll, moneyAt: all.slice(0, mAll).filter((s) => !s.hidden).length };
}
