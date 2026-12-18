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
 * меняет их характер разом. Цвета — только в globals.css (data-palette);
 * образцы в Настройках берут их оттуда же (SWATCHES — имена переменных).
 */
export const PALETTES = [
  { id: 'bright', label: 'Яркая', hint: 'Насыщенные цвета' },
  { id: 'soft', label: 'Мягкая', hint: 'Приглушённые цвета' },
  { id: 'grey', label: 'Серая', hint: 'Почти серые цвета' },
] as const;
/** Образцы: Дела, Деньги, Кухня, Тренировки, Чек-листы, Заметки, Отпуска. */
export const SWATCHES = ['tasks', 'money', 'kitchen', 'gym', 'lists', 'notes', 'vacations'] as const;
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
 * телефоне в разделе с цветной шапкой — её цвет, иначе — цвет фона. В
 * приложении с экрана «Домой» iPhone рисует страницу под полосой статуса
 * (black-translucent), и место под часами красит body::before в globals.css.
 */
export function syncThemeColor(): void {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const phone = window.matchMedia('(max-width: 860px)').matches;
  const band = phone && root.dataset.section && !BANDLESS.includes(root.dataset.section);
  const color = toHex((band ? css.getPropertyValue('--sec') : css.getPropertyValue('--ground')).trim());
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

/**
 * Любой цвет CSS → #rrggbb для <meta theme-color>. Цвета разделов на экранах
 * P3 заданы в oklch() (src/styles/motion.css), а полоса статуса iPhone
 * надёжно понимает только обычный hex: рисуем пиксель на холсте и читаем его.
 */
let probe: CanvasRenderingContext2D | null = null;
function toHex(color: string): string {
  if (!color || /^#[0-9a-f]{3,8}$/i.test(color)) return color;
  try {
    probe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!probe) return color;
    probe.clearRect(0, 0, 1, 1);
    probe.fillStyle = '#000';
    probe.fillStyle = color;
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return `#${[r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
  } catch {
    return color;
  }
}

/** Разделы без цветной полосы сверху (сейчас таких нет — у «Дел» тоже шапка). */
export const BANDLESS: string[] = [];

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
  ['/focus', 'focus'],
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
