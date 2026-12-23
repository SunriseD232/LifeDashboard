import type { Metadata, Viewport } from 'next';
import AppShell from '@/components/AppShell';
import { BG_COOKIE, BGS, PALETTE_COOKIE, PALETTES, SECTIONS, SIZE_COOKIE, SIZES, THEME_COOKIE, THEMES } from '@/lib/theme';
// Шрифты — те же, что на макете в Claude Design, из пакетов @fontsource:
// файлы лежат в сборке и отдаются с нашего сервера, без внешних запросов.
// Каждый пакет подключает и латиницу, и кириллицу (unicode-range — браузер
// скачает только нужное).
import '@fontsource/manrope/500.css';
import '@fontsource/manrope/600.css';
import '@fontsource/manrope/700.css';
import '@fontsource/manrope/800.css';
import '@fontsource/jetbrains-mono/700.css';
import '@fontsource/onest/600.css';
import '@fontsource/onest/700.css';
import '@fontsource/onest/800.css';
import '@fontsource/golos-text/400.css';
import '@fontsource/golos-text/500.css';
import '@fontsource/golos-text/600.css';
import '@fontsource/jetbrains-mono/500.css';
import './globals.css';
import '../styles/hub.css';
import '../styles/composer.css';
import '../styles/tasks.css';
import '../styles/kitchen.css';
import '../styles/gym.css';
import '../styles/heat.css';
import '../styles/settings.css';
// Движение — последним: перекрывает старые переходы (src/lib/motion.ts).
import '../styles/motion.css';

const SPLASH = ([
  [1320, 2868, 3],
  [1206, 2622, 3],
  [1290, 2796, 3],
  [1179, 2556, 3],
  [1284, 2778, 3],
  [1170, 2532, 3],
  [1080, 2340, 3],
  [1242, 2688, 3],
  [1125, 2436, 3],
  [828, 1792, 2],
  [750, 1334, 2],
] as const).flatMap(([w, h, r]) =>
  (['light', 'dark'] as const).map((t) => ({
    url: `/task/splash/splash-${w}x${h}-${t}.png`,
    media: `(device-width: ${w / r}px) and (device-height: ${h / r}px) and (-webkit-device-pixel-ratio: ${r}) and (orientation: portrait) and (prefers-color-scheme: ${t})`,
  })),
);

export const metadata: Metadata = {
  // У каждого раздела своё название вкладки: по нему диктор объявляет переход.
  title: { default: 'LifeDashboard', template: '%s · LifeDashboard' },
  description: 'Дела, чек-листы и напоминания на каждый день',
  // Манифест и значок для экрана «Домой»: на iPhone push-уведомления
  // работают только у сайта, добавленного туда (см. src/lib/pushClient.ts).
  manifest: '/task/manifest.webmanifest',
  icons: {
    icon: [{ url: '/task/icon-192.png', sizes: '192x192', type: 'image/png' }],
    apple: [{ url: '/task/apple-touch-icon.png', sizes: '180x180' }],
  },
  // Заставка при запуске с экрана «Домой» — цветом фона приложения, без белой
  // вспышки (у каждого iPhone свой размер; светлая и тёмная по теме системы).
  appleWebApp: { capable: true, title: 'LifeDashboard', statusBarStyle: 'black-translucent', startupImage: SPLASH },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // maximumScale не ставим: Android тогда запрещает зум пальцами. Залипший
  // после поворота зум на iPhone лечат text-size-adjust и overflow-x: clip.
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#eceef2' },
    { media: '(prefers-color-scheme: dark)', color: '#0e1615' },
  ],
};

/**
 * Оформление из кук — на <html> до первой отрисовки, чтобы тёмная тема не
 * мигала светлой. Раньше куки читал сервер (cookies()), но тогда КАЖДАЯ
 * страница становилась динамической: переход по меню ждал ответа сервера, а
 * не открывался сразу из предзагрузки. Скрипт в <head> делает то же самое в
 * браузере, и страницы остаются статическими.
 */
const ATTRS: [string, string, readonly string[], string][] = [
  ['theme', THEME_COOKIE, THEMES, ''],
  // Старая кука ld_accent больше не читается: цвет теперь у каждого раздела свой.
  ['palette', PALETTE_COOKIE, PALETTES.map((p) => p.id), 'bright'],
  ['size', SIZE_COOKIE, SIZES.map((x) => x.id), 'md'],
  ['bg', BG_COOKIE, BGS.map((b) => b.id), 'cool'],
];
const LOOKS = `(function(){try{var c=document.cookie,h=document.documentElement;${JSON.stringify(ATTRS)}.forEach(function(a){var m=c.match(new RegExp('(?:^|; )'+a[1]+'=([^;]*)'));if(m&&a[2].indexOf(m[1])>=0&&m[1]!==a[3])h.setAttribute('data-'+a[0],m[1])});var p=location.pathname.replace(/^\\/task/,'')||'/';${JSON.stringify(SECTIONS)}.some(function(x){if(p===x[0]||p.indexOf(x[0]+'/')===0){h.setAttribute('data-section',x[1]);return true}})}catch(e){}})()`;
// Раздел — тоже до отрисовки: первый кадр сразу в цвете раздела (AppShell потом следит за переходами).

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // data-theme="system" по умолчанию; скрипт заменит его выбранной темой.
  // suppressHydrationWarning — атрибуты <html> меняет скрипт до React.
  return (
    <html lang="ru" data-theme="system" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LOOKS }} />
      </head>
      <body>
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
