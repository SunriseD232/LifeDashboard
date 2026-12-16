/**
 * Оформление: выбор на устройстве (куки), см. src/components/ThemeToggle.tsx.
 * Скрипт в src/app/layout.tsx до отрисовки ставит атрибуты на <html> —
 * страница не мигает чужими цветами при загрузке.
 */
export type Theme = 'system' | 'light' | 'dark';

export const THEMES: Theme[] = ['system', 'light', 'dark'];
export const THEME_COOKIE = 'ld_theme';

/**
 * Цветовая гамма: у каждого раздела свой цвет (шапка, «+», кнопки), гамма
 * меняет их характер разом. Цвета — в globals.css (data-palette); здесь —
 * образцы для Настроек: Дела, Деньги, Кухня, Тренировки, Чек-листы.
 */
export const PALETTES = [
  { id: 'bright', label: 'Яркая', hint: 'насыщенные цвета разделов', colors: ['#2f6bd8', '#0e7c7b', '#b4530a', '#6d4ad8', '#2f7d32'] },
  { id: 'soft', label: 'Мягкая', hint: 'приглушённые, спокойные', colors: ['#4f6fae', '#3d7f7b', '#a5623a', '#72649f', '#4f7d55'] },
  { id: 'grey', label: 'Серая', hint: 'почти без цвета', colors: ['#44516a', '#3f5a57', '#5f4c40', '#514a66', '#475a4b'] },
] as const;
export type Palette = (typeof PALETTES)[number]['id'];
export const PALETTE_COOKIE = 'ld_palette';
export const isPalette = (v: unknown): v is Palette => PALETTES.some((p) => p.id === v);

/** Размер текста: множитель --fs у всех font-size. */
export const SIZES = [
  { id: 'sm', label: 'Мельче' },
  { id: 'md', label: 'Обычный' },
  { id: 'lg', label: 'Крупнее' },
  { id: 'xl', label: 'Крупный' },
] as const;
export type Size = (typeof SIZES)[number]['id'];
export const SIZE_COOKIE = 'ld_size';

/** Фон: оттенок подложки, карточек и линий. light/dark — для образца в настройках. */
export const BGS = [
  { id: 'cool', label: 'Прохладный', light: ['#eceef2', '#ffffff'], dark: ['#0e1615', '#16211f'] },
  { id: 'neutral', label: 'Нейтральный', light: ['#f1f1f2', '#ffffff'], dark: ['#121214', '#1b1b1e'] },
  { id: 'warm', label: 'Тёплый', light: ['#f5f0e8', '#fffdf9'], dark: ['#17130e', '#211b15'] },
  { id: 'blue', label: 'Голубой', light: ['#eef2f8', '#ffffff'], dark: ['#0e131b', '#161d28'] },
  { id: 'lavender', label: 'Лавандовый', light: ['#f3f0f8', '#ffffff'], dark: ['#14111b', '#1d1927'] },
  { id: 'rose', label: 'Розовый', light: ['#f8eff2', '#ffffff'], dark: ['#1a1013', '#24181c'] },
] as const;
export type Bg = (typeof BGS)[number]['id'];
export const BG_COOKIE = 'ld_bg';
export const isBg = (v: unknown): v is Bg => BGS.some((b) => b.id === v);

export const isSize = (v: unknown): v is Size => SIZES.some((s) => s.id === v);

/** Запомнить выбор на этом устройстве на год. */
export function saveCookie(name: string, value: string): void {
  document.cookie = `${name}=${value}; path=/task; max-age=31536000; samesite=lax`;
}

/**
 * Цвет полосы статуса iPhone и панели браузера (meta theme-color): на
 * телефоне в разделе с цветной шапкой — её цвет, иначе — цвет фона. Система
 * сама красит эту полосу, страница туда не дотягивается.
 */
export function syncThemeColor(): void {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const phone = window.matchMedia('(max-width: 860px)').matches;
  const band = phone && root.dataset.section && !BANDLESS.includes(root.dataset.section);
  const color = (band ? css.getPropertyValue('--sec') : css.getPropertyValue('--ground')).trim();
  if (!color) return;
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (!metas.length) {
    const m = document.createElement('meta');
    m.name = 'theme-color';
    document.head.appendChild(m);
    m.content = color;
    return;
  }
  // Next ставит две (светлая и тёмная тема через media) — обе одним цветом.
  metas.forEach((m) => {
    m.content = color;
    m.removeAttribute('media');
  });
}

/** Разделы без цветной полосы сверху: в «Делах» вместо неё часы (макет «Итог»). */
export const BANDLESS = ['tasks'];

/**
 * Раздел по адресу — его цвет у шапки, «+» и кнопок (globals.css, data-section).
 * У каждого раздела свой; главная — без раздела (цвет фона сверху).
 */
export const SECTIONS: [string, string][] = [
  ['/tasks', 'tasks'],
  ['/money', 'money'],
  ['/kitchen', 'kitchen'],
  ['/workouts', 'gym'],
  ['/lists', 'lists'],
  ['/notes', 'notes'],
  ['/vacations', 'vacations'],
  // Итоги недели и разбор — про дела: синие, но с цветной шапкой.
  ['/week', 'week'],
  ['/review', 'week'],
  ['/settings', 'more'],
  ['/more', 'more'],
  ['/guide', 'more'],
  ['/support', 'more'],
];
export function sectionOf(path: string): string | null {
  for (const [p, sec] of SECTIONS) if (path === p || path.startsWith(`${p}/`)) return sec;
  return null;
}
