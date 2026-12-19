import { useEffect, useRef } from 'react';

/**
 * Свайп от левого края экрана на телефоне — открыть меню «☰».
 *
 * Сам iPhone на этот жест делает «Назад». Касание, начатое у самого края
 * (EDGE_PX), забираем себе: preventDefault на touchstart (слушатель не
 * пассивный) — так установленное на экран «Домой» приложение не уходит
 * назад, и stopPropagation в фазе перехвата — чтобы строки со свайпом
 * («Сделано» вправо) и плитки не поехали вместе с меню.
 *
 * Цена: у края нет обычного касания и прокрутки. Поэтому короткое касание
 * превращаем в клик сами, а вертикальное движение — в прокрутку.
 */

export const EDGE_PX = 20;
/** Сдвиг, после которого понятно, куда тянут. */
const SLOP = 8;

export interface EdgeSwipe {
  /** Можно ли сейчас начинать (меню закрыто, нет окон поверх). */
  enabled: () => boolean;
  /** Палец пошёл вправо — показать меню у края. */
  start: () => void;
  /** dx — на сколько протянули от края, px. */
  move: (dx: number) => void;
  /** Отпустили: v — скорость вправо, px/мс. */
  end: (dx: number, v: number) => void;
}

function scrollerOf(el: Element | null): Element | null {
  for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight) return n;
  }
  return null;
}

export function useEdgeSwipe(h: EdgeSwipe): void {
  const ref = useRef(h);
  ref.current = h;
  useEffect(() => {
    const phone = window.matchMedia('(max-width: 860px)');
    let g: {
      id: number;
      x: number;
      y: number;
      lastX: number;
      lastY: number;
      lastT: number;
      v: number;
      mode: 'wait' | 'drawer' | 'scroll';
      target: Element | null;
    } | null = null;

    const own = (e: Event) => {
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
    };
    // Касание — это ещё и pointer-события (они идут раньше touch): строки
    // со свайпом слушают их. Начатое у края им не отдаём.
    const pointer = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') return;
      if (e.type === 'pointerdown' ? e.clientX <= EDGE_PX && phone.matches && ref.current.enabled() : g) e.stopPropagation();
    };

    const start = (e: TouchEvent) => {
      // Один палец на экране, а жест ещё «идёт» — прошлый touchend потерялся
      // (приложение ушло в фон посреди жеста): забываем его.
      if (g && e.touches.length === 1) {
        if (g.mode === 'drawer') ref.current.end(0, 0);
        g = null;
      }
      if (g || e.touches.length !== 1 || !phone.matches) return;
      const t = e.touches[0];
      if (t.clientX > EDGE_PX || !ref.current.enabled()) return;
      own(e);
      g = { id: t.identifier, x: t.clientX, y: t.clientY, lastX: t.clientX, lastY: t.clientY, lastT: e.timeStamp, v: 0, mode: 'wait', target: e.target as Element };
    };
    const move = (e: TouchEvent) => {
      if (!g) return;
      const t = [...e.changedTouches].find((c) => c.identifier === g!.id);
      if (!t) return;
      own(e);
      const dx = t.clientX - g.x;
      const dy = t.clientY - g.y;
      if (g.mode === 'wait') {
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        g.mode = dx > 0 && Math.abs(dx) > Math.abs(dy) ? 'drawer' : 'scroll';
        if (g.mode === 'drawer') ref.current.start();
      }
      if (g.mode === 'drawer') {
        const dt = Math.max(1, e.timeStamp - g.lastT);
        g.v = 0.7 * g.v + 0.3 * ((t.clientX - g.lastX) / dt);
        ref.current.move(Math.max(0, dx));
      } else {
        const by = g.lastY - t.clientY;
        const sc = scrollerOf(g.target);
        if (sc) sc.scrollTop += by;
        else window.scrollBy(0, by);
      }
      g.lastX = t.clientX;
      g.lastY = t.clientY;
      g.lastT = e.timeStamp;
    };
    const end = (e: TouchEvent) => {
      if (!g) return;
      const t = [...e.changedTouches].find((c) => c.identifier === g!.id);
      if (!t) return;
      own(e);
      const s = g;
      g = null;
      if (s.mode === 'drawer') ref.current.end(Math.max(0, t.clientX - s.x), e.type === 'touchcancel' ? 0 : s.v);
      else if (s.mode === 'wait' && e.type === 'touchend') {
        // Обычное касание у края: клика браузер уже не пришлёт — шлём сами.
        // Под пальцем может быть <svg>/<path> иконки — у них нет click(),
        // поэтому шлём событие: оно всплывёт до кнопки или ссылки.
        const el = document.elementFromPoint(t.clientX, t.clientY);
        if (el instanceof HTMLElement && el.matches('input, textarea, select, [contenteditable="true"]')) el.focus();
        el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window, clientX: t.clientX, clientY: t.clientY }));
      }
    };

    const opt = { capture: true, passive: false } as const;
    window.addEventListener('pointerdown', pointer, true);
    window.addEventListener('pointermove', pointer, true);
    window.addEventListener('pointerup', pointer, true);
    window.addEventListener('pointercancel', pointer, true);
    window.addEventListener('touchstart', start, opt);
    window.addEventListener('touchmove', move, opt);
    window.addEventListener('touchend', end, opt);
    window.addEventListener('touchcancel', end, opt);
    return () => {
      window.removeEventListener('pointerdown', pointer, true);
      window.removeEventListener('pointermove', pointer, true);
      window.removeEventListener('pointerup', pointer, true);
      window.removeEventListener('pointercancel', pointer, true);
      window.removeEventListener('touchstart', start, opt);
      window.removeEventListener('touchmove', move, opt);
      window.removeEventListener('touchend', end, opt);
      window.removeEventListener('touchcancel', end, opt);
    };
  }, []);
}
