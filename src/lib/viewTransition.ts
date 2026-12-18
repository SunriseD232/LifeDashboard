'use client';

import { calm } from './motion';

/**
 * Переходы между экранами на телефоне (View Transitions; iOS 18+, Chrome).
 *
 * Главное: нажали плитку на главной — она «разворачивается» в цветную шапку
 * раздела; вернулись на главную ссылкой («☰ → Главная», «‹ назад») — шапка
 * сворачивается обратно в ту же плитку. Браузер сам анимирует элементы с
 * одинаковым view-transition-name на старом и новом экране.
 *
 * Как устроено:
 * - перехватываем нажатия на внутренние ссылки (только с главной и на главную);
 * - document.startViewTransition(): старый кадр снят, внутри — router.push и
 *   ждём, пока новый экран действительно нарисует шапку (не дольше 300 мс:
 *   до конца ожидания старый кадр заморожен);
 * - имена ставим только на нужные элементы и снимаем после: одинаковое имя у
 *   двух элементов отменяет весь переход.
 * Где View Transitions нет, или включено «Уменьшить движение», — обычный
 * переход, как раньше. Кнопки «назад» браузера не трогаем (его popstate
 * обрабатывает Next — там остаётся прежний сдвиг экрана).
 */

const HERO = 'vt-hero';
// Шапка заготовки загрузки (Skeleton) — не цель: ждём настоящую.
const HEADS = '.page-head:not(.skel-head), .m-head';

type Doc = Document & { startViewTransition?: (cb: () => Promise<void> | void) => { finished: Promise<void>; ready: Promise<void> } };

let path = '';
let waiters: (() => void)[] = [];
let running = false;
/** С какой плитки ушли в раздел — чтобы вернуться в неё же. */
let lastTile: { tid: string; section: string } | null = null;

/** AppShell сообщает о каждом новом адресе (после отрисовки). */
export function notePath(p: string) {
  path = p;
  const w = waiters;
  waiters = [];
  w.forEach((f) => f());
}

/** Идёт ли сейчас переход (AppShell тогда не включает свой сдвиг экрана). */
export function transitioning(): boolean {
  return running;
}

const BASE = '/task';
const strip = (p: string) => p.replace(/^\/task(?=\/|$)/, '') || '/';
const sectionOf = (p: string) => '/' + (p.split('/')[1] ?? '');

function wait(check: () => boolean, max: number): Promise<void> {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      if (check() || Date.now() - start > max) resolve();
      else window.setTimeout(tick, 16);
    };
    tick();
  });
}

function name(el: Element | null | undefined, n: string) {
  if (el) (el as HTMLElement).style.viewTransitionName = n;
}
function clearNames() {
  document.querySelectorAll<HTMLElement>('[style*="view-transition-name"]').forEach((el) => {
    if (el.style.viewTransitionName.startsWith('vt-')) el.style.viewTransitionName = '';
  });
}

function supported(): boolean {
  return typeof document !== 'undefined' && typeof (document as Doc).startViewTransition === 'function' && window.matchMedia('(max-width: 860px)').matches && !calm();
}

/**
 * Перейти с анимацией. from — элемент, который «разворачивается» (плитка);
 * без него — возврат на главную: шапка сворачивается в плитку, с которой ушли.
 */
export function go(push: (href: string) => void, href: string, from?: HTMLElement | null): boolean {
  if (!supported() || running) return false;
  const to = strip(href.split(/[?#]/)[0]);
  const here = path;
  const back = to === '/' && here !== '/';
  const tile = from?.closest<HTMLElement>('[data-tid]');
  if (!from && !back) return false;
  const doc = document as Doc;
  running = true;
  document.documentElement.classList.add(back ? 'vt-back' : 'vt-open');

  // Старый кадр: что морфим.
  if (from) {
    name(from, HERO);
    lastTile = tile?.dataset.tid ? { tid: tile.dataset.tid, section: sectionOf(to) } : null;
  } else {
    name(document.querySelector(HEADS), HERO);
  }

  let pushed = false;
  const t = doc.startViewTransition!(async () => {
    // В новом кадре имя должно быть только у нового элемента.
    clearNames();
    if (!pushed) {
      pushed = true;
      push(href);
    }
    await wait(() => path === to && (back ? !!document.querySelector('[data-tid]') : !!document.querySelector(HEADS)), 300);
    if (back) {
      const tid = lastTile && lastTile.section === sectionOf(here) ? lastTile.tid : null;
      const el = tid ? document.querySelector(`[data-tid="${CSS.escape(tid)}"] > *`) : null;
      if (el) name(el, HERO);
    } else {
      name(document.querySelector(HEADS), HERO);
    }
  });
  let over = false;
  const done = () => {
    if (over) return;
    over = true;
    clearNames();
    running = false;
    document.documentElement.classList.remove('vt-open', 'vt-back');
  };
  t.finished.then(done, done);
  // Браузер так и не снял кадр (приложение свернули, переход отменён) —
  // переходим без анимации: нажатие не должно теряться.
  t.ready.catch(() => undefined);
  window.setTimeout(() => {
    if (!pushed) {
      pushed = true;
      clearNames();
      push(href);
    }
  }, 700);
  window.setTimeout(done, 2000);
  return true;
}

/**
 * Ловим нажатия на ссылки: с плитки/сводки главной — разворот; любая ссылка
 * на главную из раздела — сворачивание. Остальное — как было.
 */
export function installLinkTransitions(push: (href: string) => void): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || a.target || a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || !(url.pathname === BASE || url.pathname.startsWith(`${BASE}/`))) return;
    const to = strip(url.pathname);
    const href = to + url.search + url.hash;
    if (to === path && !url.search) return;
    // С главной: плитка или сводка — разворачивается сама ссылка.
    const fromHub = path === '/' && to !== '/' && a.matches('.hub-slot > .hub-tile, .hub-stat');
    const toHub = to === '/' && path !== '/';
    if (!fromHub && !toHub) return;
    if (go(push, href, fromHub ? a : null)) e.preventDefault();
  };
  // Раньше Next (он слушает ссылки на самих <a>): capture на документе.
  document.addEventListener('click', onClick, true);
  return () => document.removeEventListener('click', onClick, true);
}
