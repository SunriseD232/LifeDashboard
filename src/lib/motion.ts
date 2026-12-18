'use client';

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
