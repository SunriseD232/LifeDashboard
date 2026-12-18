'use client';

import { useEffect, useRef } from 'react';

/**
 * Движение: общие помощники для анимаций (стили — src/styles/motion.css).
 *
 * - calm(): включено ли «Уменьшить движение» — тогда вместо полётов проявление.
 * - haptic(): лёгкий щелчок вибрацией на iPhone (iOS 18+). Официального API у
 *   Safari нет, поэтому нажимаем спрятанный переключатель <input switch> —
 *   система сама даёт отклик. Где не сработает — просто ничего не произойдёт.
 *   Вызывать только из обработчика касания/клика (не из touchmove/таймера).
 * - initMotion(): один раз при запуске — :active на iPhone и т. п.
 */

/** Пружины для element.animate() (те же, что в motion.css; ~0,3 с); старый Safari — запасная кривая. */
const LINEAR = typeof CSS !== 'undefined' && !!CSS.supports?.('transition-timing-function', 'linear(0, 1)');
export const SPRING: string = LINEAR
  ? 'linear(0, 0.053, 0.176, 0.323, 0.476, 0.62, 0.753, 0.855, 0.934, 0.993, 1.03, 1.051, 1.061, 1.062, 1.057, 1.049, 1.039, 1.03, 1.021, 1.013, 1.007, 1.003, 1, 0.998, 1)'
  : 'cubic-bezier(0.34, 1.4, 0.5, 1)';
/** Быстрая, почти без перелёта — для того, что подъезжает на место. */
export const SPRING_SNAPPY: string = LINEAR
  ? 'linear(0, 0.062, 0.185, 0.331, 0.477, 0.608, 0.72, 0.809, 0.877, 0.927, 0.963, 0.986, 1.001, 1.009, 1.013, 1.013, 1.013, 1.011, 1.009, 1.007, 1.005, 1.004, 1.003, 1.002, 1)'
  : 'cubic-bezier(0.2, 0.8, 0.2, 1)';

export function calm(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let hapticLabel: HTMLLabelElement | null = null;

function hapticEl(): HTMLLabelElement | null {
  if (hapticLabel?.isConnected) return hapticLabel;
  if (typeof document === 'undefined') return null;
  const label = document.createElement('label');
  label.setAttribute('aria-hidden', 'true');
  label.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none';
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  label.appendChild(input);
  document.body.appendChild(label);
  hapticLabel = label;
  return label;
}

/** Лёгкий тактильный щелчок (iPhone с iOS 18; на Android — короткая вибрация). */
export function haptic(): void {
  try {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator && !/iPhone|iPad/.test(navigator.userAgent)) {
      navigator.vibrate?.(8);
      return;
    }
    hapticEl()?.click();
  } catch {
    /* нет — и ладно */
  }
}

let inited = false;

/** Один раз при запуске приложения. */
export function initMotion(): void {
  if (inited || typeof document === 'undefined') return;
  inited = true;
  // Без слушателя touchstart Safari на iPhone не включает :active у кнопок.
  document.addEventListener('touchstart', () => undefined, { passive: true });
}

/** Число с пружиной: для полосок и счётчиков без CSS. */
export function springTo(from: number, to: number, ms: number, step: (v: number) => void): () => void {
  if (calm() || from === to) {
    step(to);
    return () => undefined;
  }
  const start = performance.now();
  let raf = 0;
  const tick = (t: number) => {
    const p = Math.min(1, (t - start) / ms);
    // Затухающая пружина: лёгкий перелёт и успокоение.
    const e = p >= 1 ? 1 : 1 - Math.exp(-6 * p) * Math.cos(9 * p);
    step(from + (to - from) * e);
    if (p < 1) raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

/**
 * Дело отмечено: галочка прорисовывается, строка зачёркивается (класс
 * .is-leaving, см. motion.css), потом строка схлопывается, и соседи
 * подъезжают на её место. then() — само действие (отметить), после анимации.
 * Повторное нажатие во время анимации ничего не делает.
 */
let lastAct = 0;
/** Человек сам только что отметил дело (а не пришло от семьи) — для праздника «день закрыт». */
export function actedRecently(): boolean {
  return Date.now() - lastAct < 4000;
}

/** Что подъезжает на место ушедшей строки (соседи в списках и на главной). */
const FLOW = '.swipe, .hub-task, .hub-more, .hub-pbar, .hub-summary, .rows-card, .group-title, .hub-slot, .hub-stats, details, .card';

export function leave(el: Element | null | undefined, then: () => void, opts: { hold?: number } = {}): void {
  const node = el as HTMLElement | null;
  if (!node || calm() || typeof node.animate !== 'function') {
    lastAct = Date.now();
    then();
    return;
  }
  if (node.dataset.leaving) return;
  lastAct = Date.now();
  node.dataset.leaving = '1';
  node.classList.add('is-leaving');
  const hold = opts.hold ?? 300;
  window.setTimeout(() => {
    // Уходит сдвигом и прозрачностью (на видеочипе), а не высотой.
    const out = node.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translate3d(28px, 0, 0) scale(0.98)' }], {
      duration: 180,
      easing: 'cubic-bezier(0.4, 0, 1, 1)',
      fill: 'forwards',
    });
    let fired = false;
    const done = () => {
      if (fired) return;
      fired = true;
      // Где стояли соседи ниже строки — после её ухода они подъедут, а не прыгнут.
      const top = node.getBoundingClientRect().top;
      const before = new Map<HTMLElement, number>();
      document.querySelectorAll<HTMLElement>(FLOW).forEach((x) => {
        if (x === node || node.contains(x) || x.contains(node)) return;
        const r = x.getBoundingClientRect();
        if (r.top > top && r.top < window.innerHeight + 100 && before.size < 40) before.set(x, r.top);
      });
      // Внутри уже двигаемого блока не двигаем ещё раз — иначе сдвиг удвоится.
      const outer = [...before.keys()];
      outer.forEach((x) => {
        if (outer.some((y) => y !== x && y.contains(x))) before.delete(x);
      });
      try {
        then();
      } catch (err) {
        out.cancel();
        node.classList.remove('is-leaving');
        delete node.dataset.leaving;
        throw err;
      }
      const flip = () => {
        before.forEach((was, x) => {
          if (!x.isConnected) return;
          const dy = was - x.getBoundingClientRect().top;
          if (Math.abs(dy) > 1) x.animate([{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'none' }], { duration: 300, easing: SPRING_SNAPPY });
        });
        // Строка осталась (повтор, отметку вернули) — показать как было.
        if (node.isConnected) {
          out.cancel();
          node.classList.remove('is-leaving');
          delete node.dataset.leaving;
        }
      };
      // Ждём, пока React уберёт строку (его обновление идёт отдельной задачей,
      // позже кадра): проверяем каждые 16 мс, не дольше 160 мс.
      let tries = 0;
      const wait = () => {
        if (node.isConnected && tries++ < 10) window.setTimeout(wait, 16);
        else flip();
      };
      window.setTimeout(wait, 0);
    };
    out.onfinish = done;
    window.setTimeout(done, 240);
  }, hold);
}

/**
 * Вспышка частиц из элемента — цветом раздела. Для редких событий
 * (закрыто последнее дело дня), не для каждого нажатия.
 */
export function burst(from: Element | null | undefined, colors?: string[]): void {
  if (!from || calm() || typeof document === 'undefined') return;
  const r = from.getBoundingClientRect();
  const layer = document.createElement('div');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:200;overflow:hidden';
  document.body.appendChild(layer);
  const css = getComputedStyle(document.documentElement);
  const sec = css.getPropertyValue('--sec').trim() || '#2f6bd8';
  const palette = colors ?? [sec, css.getPropertyValue('--sec-kitchen').trim(), css.getPropertyValue('--sec-gym').trim(), css.getPropertyValue('--sec-lists').trim(), '#ffd34d'];
  const cx = r.left + r.width / 2;
  const cy = r.top + Math.min(r.height / 2, 80);
  const n = 34;
  let left = n;
  for (let i = 0; i < n; i++) {
    const p = document.createElement('i');
    const size = 5 + Math.random() * 6;
    const round = Math.random() < 0.45;
    p.style.cssText = `position:absolute;left:${cx}px;top:${cy}px;width:${size}px;height:${round ? size : size * 0.45}px;border-radius:${round ? '50%' : '2px'};background:${palette[i % palette.length]};will-change:transform,opacity`;
    layer.appendChild(p);
    const a = (Math.PI * 2 * i) / n + Math.random() * 0.4;
    const dist = 70 + Math.random() * Math.min(160, r.width * 0.55);
    const dx = Math.cos(a) * dist;
    const dy = Math.sin(a) * dist * 0.75 - 30;
    const rot = (Math.random() - 0.5) * 720;
    p.animate(
      [
        { transform: 'translate(-50%,-50%) scale(0.3)', opacity: 1 },
        { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) rotate(${rot / 2}deg) scale(1)`, opacity: 1, offset: 0.55 },
        { transform: `translate(calc(-50% + ${dx * 1.15}px), calc(-50% + ${dy + 90}px)) rotate(${rot}deg) scale(0.8)`, opacity: 0 },
      ],
      { duration: 900 + Math.random() * 400, easing: 'cubic-bezier(0.15, 0.7, 0.3, 1)', fill: 'forwards' },
    ).onfinish = () => {
      if (--left === 0) layer.remove();
    };
  }
  window.setTimeout(() => layer.remove(), 2500);
}

/**
 * Праздник «день закрыт»: счётчик дел на сегодня дошёл до нуля сразу после
 * отметки человеком — частицы из элемента. Раз за день.
 */
export function useDayClosed(left: number, total: number, target: () => Element | null | undefined): void {
  const prev = useRef(left);
  useEffect(() => {
    const was = prev.current;
    prev.current = left;
    if (!(was > 0 && left === 0 && total > 0 && actedRecently())) return;
    const day = new Date().toDateString();
    try {
      if (sessionStorage.getItem('ld:day-closed') === day) return;
      sessionStorage.setItem('ld:day-closed', day);
    } catch {
      /* без хранилища — просто празднуем */
    }
    // Строка ещё схлопывается — подождём, чтобы вспышка была на месте.
    const t = window.setTimeout(() => {
      burst(target());
      haptic();
    }, 120);
    return () => window.clearTimeout(t);
  }, [left, total]); // eslint-disable-line react-hooks/exhaustive-deps
}

/**
 * Записи «улетают» в свои разделы — к кнопке «☰» (там все разделы), по
 * очереди. Ждём конца (не дольше ~0,7 с), потом окно закрывается.
 */
export function flyAway(items: Element[], to: Element | null): Promise<void> {
  if (!items.length || calm() || typeof (items[0] as HTMLElement).animate !== 'function') return Promise.resolve();
  const t = to?.getBoundingClientRect();
  return new Promise((resolve) => {
    let left = items.length;
    const end = () => {
      if (--left <= 0) resolve();
    };
    items.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      const dx = t ? t.left + t.width / 2 - (r.left + r.width / 2) : 0;
      const dy = t ? t.top + t.height / 2 - (r.top + r.height / 2) : -160;
      (el as HTMLElement).animate(
        [
          { transform: 'none', opacity: 1 },
          { transform: `translate(${dx * 0.15}px, ${12}px) scale(1.02)`, opacity: 1, offset: 0.2 },
          { transform: `translate(${dx}px, ${dy}px) scale(0.12)`, opacity: 0 },
        ],
        { duration: 520, delay: i * 70, easing: 'cubic-bezier(0.5, 0, 0.2, 1)', fill: 'forwards' },
      ).onfinish = end;
    });
    window.setTimeout(resolve, 520 + items.length * 70 + 150);
  });
}
