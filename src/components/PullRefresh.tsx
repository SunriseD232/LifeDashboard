'use client';

import { useEffect, useRef, useState } from 'react';
import { haptic } from '@/lib/motion';
import { Icon } from './icons';

const PULL = 72;

/**
 * «Потяните вниз, чтобы обновить» — в приложении с экрана «Домой» у iPhone
 * своего такого нет. Тянем от самого верха страницы (не в окне и не в меню):
 * кружок цвета раздела опускается и поворачивается, у порога — щелчок;
 * отпустили за порогом — onRefresh(), кружок крутится, пока он идёт.
 * Только касание; прокрутку не трогаем (слушатели пассивные).
 */
export default function PullRefresh({ onRefresh }: { onRefresh: () => Promise<unknown> }) {
  const [dy, setDy] = useState(0);
  const [busy, setBusy] = useState(false);
  const st = useRef<{ y: number; x: number; on: boolean; armed: boolean } | null>(null);
  const run = useRef(onRefresh);
  run.current = onRefresh;
  const busyRef = useRef(false);

  useEffect(() => {
    if (!window.matchMedia('(max-width: 860px)').matches) return;
    const blocked = (t: EventTarget | null) =>
      !!(t as HTMLElement | null)?.closest?.('.sheet-scrim, .drawer-scrim, [role="dialog"], .swipe, .hub-grid.reordering, input, textarea, select') ||
      document.body.style.overflow === 'hidden';
    // Палец во внутреннем списке, который сам прокручен вниз, — это его прокрутка.
    const innerScrolled = (t: EventTarget | null) => {
      for (let el = t as HTMLElement | null; el && el !== document.body; el = el.parentElement) if (el.scrollTop > 0) return true;
      return false;
    };
    const start = (e: TouchEvent) => {
      if (innerScrolled(e.target) || busyRef.current || e.touches.length !== 1 || window.scrollY > 0 || blocked(e.target)) {
        st.current = null;
        return;
      }
      st.current = { y: e.touches[0].clientY, x: e.touches[0].clientX, on: false, armed: false };
    };
    const move = (e: TouchEvent) => {
      const s = st.current;
      if (!s) return;
      // Подняли плитку главной или открыли окно посреди жеста — это не обновление.
      if (document.querySelector('.hub-grid.reordering') || document.body.style.overflow === 'hidden') {
        st.current = null;
        setDy(0);
        return;
      }
      const my = e.touches[0].clientY - s.y;
      const mx = e.touches[0].clientX - s.x;
      if (!s.on) {
        if (Math.abs(mx) > Math.abs(my) || my < 10 || window.scrollY > 0) {
          if (Math.abs(mx) > 10 || my < -10) st.current = null;
          return;
        }
        s.on = true;
      }
      // Тугая «резинка»: чем дальше, тем труднее.
      const d = Math.max(0, Math.min(140, my * 0.5));
      if (d >= PULL !== s.armed) {
        s.armed = d >= PULL;
        if (s.armed) haptic();
      }
      setDy(d);
    };
    const end = () => {
      const s = st.current;
      st.current = null;
      if (!s?.on) return;
      if (s.armed) {
        busyRef.current = true;
        setBusy(true);
        setDy(PULL * 0.75);
        Promise.resolve(run.current())
          .catch(() => undefined)
          .finally(() => {
            busyRef.current = false;
            setBusy(false);
            setDy(0);
          });
      } else setDy(0);
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: true });
    document.addEventListener('touchend', end, { passive: true });
    document.addEventListener('touchcancel', end, { passive: true });
    return () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', end);
      document.removeEventListener('touchcancel', end);
    };
  }, []);

  if (!dy && !busy) return null;
  const p = Math.min(1, dy / PULL);
  return (
    <div
      className={`ptr${busy ? ' busy' : ''}${p >= 1 ? ' armed' : ''}`}
      role="status"
      aria-label={busy ? 'Обновляю' : undefined}
      style={{ transform: `translate(-50%, ${dy - 44}px)`, opacity: Math.min(1, p * 1.4) }}
    >
      <span style={{ rotate: busy ? undefined : `${p * 300}deg`, scale: String(0.6 + p * 0.4) }}>
        <Icon name="repeat" size={20} strokeWidth={2.4} />
      </span>
    </div>
  );
}
