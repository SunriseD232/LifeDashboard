import { DEFAULT_HUB, hubBarChoices, type HubPrefs } from './hub';
import { PHONE_SLOTS, type Section } from './nav';

/**
 * Супер-апп: главная (хаб) и разделы — «Дашборд» (дела, заметки, кухня…) и
 * «Деньги». Отдельной главной у «Дашборда» нет — всё на сегодня на главной.
 * У каждого своё нижнее меню на телефоне. Переходы едут: вглубь и
 * вправо по меню — справа налево, назад к главной и влево — слева направо.
 */

export type Context = 'hub' | 'dash' | 'money' | 'kitchen' | 'gym';

export interface BarItem {
  href: string;
  label: string;
  icon: string;
  /** Вкладка ?tab=… по умолчанию: активна, когда вкладки в адресе нет. */
  dflt?: boolean;
}

/** Главная (хаб) — первая кнопка везде. */
export const HUB_ITEM: BarItem = { href: '/', label: 'Главная', icon: 'home' };
export const MONEY_HOME: BarItem = { href: '/money', label: 'Деньги', icon: 'wallet' };

/** Меню главной: две кнопки, «+» посередине, две кнопки — свои в Настройки → «Главная». */
export function hubBar(p: HubPrefs = DEFAULT_HUB, hasMoney = true): BarItem[] {
  return hubBarChoices(p, hasMoney).map(({ href, label, icon }) => ({ href, label, icon }));
}
export const HUB_BAR = hubBar();

/** Меню «Денег» (макет «Итог · Б»): главная, обзор и разделы; «+» — посередине.
 *  Настройки «Денег» — кнопкой «⋯» в шапке «Обзора». */
export const MONEY_BAR: BarItem[] = [
  HUB_ITEM,
  { href: '/money', label: 'Обзор', icon: 'wallet' },
  { href: '/money/ops', label: 'Операции', icon: 'list' },
  { href: '/money/report', label: 'Отчёты', icon: 'chart' },
  { href: '/money/accounts', label: 'Счета', icon: 'receipt' },
];

/** Меню «Кухни»: главная, «Дома», «Купить», «Готовить» (вкладки ?tab=). */
export const KITCHEN_BAR: BarItem[] = [
  HUB_ITEM,
  { href: '/kitchen?tab=home', label: 'Дома', icon: 'home' },
  { href: '/kitchen?tab=shopping', label: 'Купить', icon: 'cart' },
  { href: '/kitchen?tab=recipes', label: 'Готовить', icon: 'pot', dflt: true },
];

/** Меню «Тренировок»: главная, «Сегодня», «История», «Прогресс» (вкладки ?tab=). */
export const GYM_BAR: BarItem[] = [
  HUB_ITEM,
  { href: '/workouts?tab=today', label: 'Сегодня', icon: 'dumbbell', dflt: true },
  { href: '/workouts?tab=history', label: 'История', icon: 'clock' },
  { href: '/workouts?tab=progress', label: 'Прогресс', icon: 'chart' },
];

export const MORE_ITEM: BarItem = { href: '/more', label: 'Ещё', icon: 'dots' };

/**
 * Меню для разделов под главной (дела, заметки, чек-листы, отпуска…): то же,
 * что у главной, но из раздела всегда есть путь домой (первая кнопка) и в
 * «Ещё» — ко всем разделам и настройкам (последняя), даже если в меню главной
 * их убрали.
 */
/** Настройки (те же кнопки, что у главной): домой можно всегда, даже если «Главную» убрали из меню. */
export function withHome(hub: BarItem[], path: string): BarItem[] {
  if (path === '/' || hub.some((b) => b.href === '/')) return hub;
  return [HUB_ITEM, ...hub.slice(1)];
}

export function dashHubBar(hub: BarItem[]): BarItem[] {
  const out = [...hub];
  if (!out.some((b) => b.href === '/')) out[0] = HUB_ITEM;
  if (!out.some((b) => b.href === '/more')) out[out.length - 1] = MORE_ITEM;
  return out;
}

/** Меню «Дашборда»: главная, четыре раздела из своего порядка, «Ещё». */
export function dashBar(phone: Section[]): BarItem[] {
  return [HUB_ITEM, ...phone.slice(0, PHONE_SLOTS).map((s) => ({ href: s.href, label: s.short ?? s.label, icon: s.icon })), MORE_ITEM];
}

/** Где мы: главная и её настройки — хаб, «Деньги», «Кухня», «Тренировки»; остальное — «Дашборд». */
export function contextOf(path: string): Context {
  if (path === '/' || path === '/settings' || path.startsWith('/settings/')) return 'hub';
  if (path === '/money' || path.startsWith('/money/')) return 'money';
  if (path === '/kitchen' || path.startsWith('/kitchen/')) return 'kitchen';
  if (path === '/workouts' || path.startsWith('/workouts/')) return 'gym';
  return 'dash';
}

/**
 * Какая кнопка меню — этот адрес: самое длинное совпадение («/money/ops» важнее
 * «/money»). Кнопка с ?tab=x — когда в адресе та же вкладка, а без вкладки —
 * та, что по умолчанию (dflt). search — строка адреса после «?» (с ним или без).
 */
export function activeIndex(items: BarItem[], path: string, search = ''): number {
  const tab = new URLSearchParams(search.replace(/^\?/, '')).get('tab');
  let best = -1;
  let len = -1;
  items.forEach((it, i) => {
    const [base, query] = it.href.split('?');
    const want = query ? new URLSearchParams(query).get('tab') : null;
    const onPath = base === '/' ? path === '/' : path === base || path.startsWith(`${base}/`);
    const hit = onPath && (!want || (tab ? tab === want : path === base && !!it.dflt));
    if (hit && it.href.length > len) {
      best = i;
      len = it.href.length;
    }
  });
  return best;
}

/** Глубина раздела: дальше от главной — правее (так едут экраны и меню). */
export const RANK: Record<Context, number> = { hub: 0, dash: 1, kitchen: 2, gym: 3, money: 4 };

/**
 * Откуда приедет новый экран. Между главной и разделом — по глубине (раздел
 * правее главной), внутри раздела — по месту в меню; не знаем — справа.
 */
export function slideFrom(from: string | null, to: string, bar: (ctx: Context) => BarItem[]): 'right' | 'left' | null {
  if (!from || from === to) return null;
  const a = contextOf(from);
  const b = contextOf(to);
  if (a !== b) {
    if (a === 'hub') return 'right';
    if (b === 'hub') return 'left';
    return RANK[b] > RANK[a] ? 'right' : 'left';
  }
  const items = bar(a);
  const i = activeIndex(items, from);
  const j = activeIndex(items, to);
  if (i < 0 || j < 0 || i === j) return 'right';
  return j > i ? 'right' : 'left';
}

/**
 * Прошлый адрес — общий для оболочек LifeDashboard и «Денег» (это одно
 * приложение, модуль живёт, пока открыта вкладка).
 */
let lastPath: string | null = null;

/**
 * «Назад» и «вперёд» браузера (на iPhone — свайп от края): экран уже
 * приехал жестом системы, своя анимация поверх — второй раз. Такие переходы
 * не анимируем ни экран, ни меню.
 */
let popPending = false;
let lastWasPop = false;
if (typeof window !== 'undefined') window.addEventListener('popstate', () => (popPending = true));
export function wasPop(): boolean {
  return lastWasPop;
}

export function takeSlide(to: string, bar: (ctx: Context) => BarItem[]): { dir: 'right' | 'left'; cross: boolean } | null {
  lastWasPop = popPending;
  popPending = false;
  if (lastWasPop) {
    lastPath = to;
    return null;
  }
  const dir = slideFrom(lastPath, to, bar);
  const cross = !!lastPath && contextOf(lastPath) !== contextOf(to);
  lastPath = to;
  return dir ? { dir, cross } : null;
}

/** Класс анимации для экрана: смена раздела — едет целиком, внутри раздела — короткий сдвиг. */
export function slideClass(s: { dir: 'right' | 'left'; cross: boolean } | null): string {
  return s ? `slide-${s.cross ? 'ctx' : 'tab'}-${s.dir}` : '';
}
/** Для тестов: как будто нажали «назад». */
export function simulatePop() {
  popPending = true;
}
/** Для тестов. */
export function resetSlide() {
  lastPath = null;
  popPending = false;
  lastWasPop = false;
}
