'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { calm, SPRING } from '@/lib/motion';
import { usePlusAction } from '@/lib/plus';
import { Icon } from './icons';
import { focusInto, useModalFocus } from './useModalFocus';

/**
 * Телефонный вид: на узком экране — только список, а формы открываются
 * круглой кнопкой «+» в окне снизу. На компьютере всё как было.
 */

const PHONE = '(max-width: 860px)';

export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia(PHONE).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE);
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return phone;
}

/** Действие раздела для «+» в нижнем меню телефона (раньше — круглая кнопка над ним). */
export function Fab({ label, onClick }: { label: string; onClick: () => void }) {
  // Макет «Итог · Б»: «+» — посередине нижнего меню; раздел ставит туда своё действие.
  usePlusAction({ label, run: onClick });
  return null;
}

/** Откуда открыли окно (круглая «+»): окно вырастает из неё и сворачивается обратно. */
let origin: { el: HTMLElement; at: number } | null = null;
export function markSheetOrigin(el: HTMLElement) {
  origin = { el, at: Date.now() };
}
function takeOrigin(): HTMLElement | null {
  // Не обнуляем: в режиме разработки эффекты запускаются дважды.
  const o = origin;
  return o && Date.now() - o.at < 800 && o.el.isConnected ? o.el : null;
}
/** Центр кнопки относительно окна — оттуда окно вырастает (transform-origin). */
function originIn(btn: HTMLElement, sheet: HTMLElement): string {
  // Мерить окно без текущей анимации: уменьшенное окно дало бы неверную точку.
  sheet.getAnimations().forEach((x) => x.cancel());
  const b = btn.getBoundingClientRect();
  const r = sheet.getBoundingClientRect();
  return `${b.left + b.width / 2 - r.left}px ${b.top + b.height / 2 - r.top}px`;
}
const SMALL = { transform: 'scale(0.12)', opacity: 0 };

/**
 * Окно снизу: заголовок, крестик, содержимое; Esc и тап мимо — закрыть.
 * Живёт поверх всего (портал в body): страница позади чуть уменьшается.
 * Закрыть можно и смахнув вниз за верх окна; уезжает плавно.
 */
export function Sheet({ title, onClose, children, actions, focusField = true }: { title: string; onClose: () => void; children: React.ReactNode; actions?: React.ReactNode; /** false — не ставить курсор в поле: на телефоне клавиатура закрыла бы список. */ focusField?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const from = useRef<HTMLElement | null>(null);
  const closing = useRef(false);
  const shut = useRef(onClose);
  shut.current = onClose;

  /** Закрыть с анимацией (крестик, тап мимо, Esc, смахнули). */
  const close = useCallback((startY = 0) => {
    if (closing.current) return;
    const el = ref.current;
    if (!el || calm() || typeof el.animate !== 'function') {
      shut.current();
      return;
    }
    closing.current = true;
    if (scrim.current) scrim.current.style.pointerEvents = 'none';
    let fired = false;
    const fire = () => {
      if (fired) return;
      fired = true;
      shut.current();
      // Окно не закрыли (например, спросили «сохранить?») — вернуть его на место.
      window.setTimeout(() => {
        if (!el.isConnected) return;
        el.getAnimations().forEach((x) => x.cancel());
        scrim.current?.getAnimations().forEach((x) => x.cancel());
        closing.current = false;
        if (scrim.current) scrim.current.style.pointerEvents = '';
      }, 50);
    };
    scrim.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' });
    const btn = from.current?.isConnected && !startY ? from.current : null;
    if (btn) el.style.transformOrigin = originIn(btn, el);
    const a = btn
      ? el.animate([{ transform: 'none', opacity: 1 }, SMALL], { duration: 260, easing: 'cubic-bezier(0.5, 0, 0.75, 0)', fill: 'forwards' })
      : el.animate([{ transform: `translate3d(0, ${startY}px, 0)` }, { transform: 'translate3d(0, 100%, 0)' }], { duration: 240, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' });
    a.onfinish = fire;
    window.setTimeout(fire, 400);
  }, []);

  useModalFocus(ref, close);
  // Один раз при открытии: onClose у родителя часто новый на каждый рендер,
  // и эффект с ним в зависимостях перескакивал бы курсором на первое поле.
  useEffect(() => {
    focusInto(ref.current, focusField);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Открыли «+» — окно вырастает кругом из кнопки, а «+» поворачивается в «×».
  useLayoutEffect(() => {
    const btn = takeOrigin();
    const el = ref.current;
    if (!btn || !el || calm() || typeof el.animate !== 'function') return;
    from.current = btn;
    el.classList.add('from-origin');
    el.style.transformOrigin = originIn(btn, el);
    el.animate([SMALL, { transform: 'none', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)' });
    btn.classList.add('is-open');
    return () => btn.classList.remove('is-open');
  }, []);

  // Смахнуть вниз за верхнюю часть окна (шапку и «ручку»).
  const drag = useRef<{ y: number; t: number; dy: number; id: number } | null>(null);
  const down = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el || e.pointerType === 'mouse' || el.scrollTop > 0) return;
    if (e.clientY - el.getBoundingClientRect().top > 64) return;
    if ((e.target as HTMLElement).closest('input, textarea, select')) return;
    drag.current = { y: e.clientY, t: performance.now(), dy: 0, id: e.pointerId };
  };
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    const el = ref.current;
    if (!d || !el || e.pointerId !== d.id) return;
    const raw = e.clientY - d.y;
    if (!d.dy && Math.abs(raw) < 6) return;
    if (!d.dy) {
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* без захвата тоже работает */
      }
    }
    // Вверх — тугая «резинка», вниз — за пальцем.
    d.dy = raw > 0 ? raw : raw * 0.2;
    el.style.transition = 'none';
    el.style.transform = `translate3d(0, ${d.dy}px, 0)`;
    if (scrim.current) scrim.current.style.opacity = String(Math.max(0.3, 1 - d.dy / 500));
  };
  const up = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    const el = ref.current;
    if (!d || !el || e.pointerId !== d.id || !d.dy) return;
    const v = d.dy / Math.max(1, performance.now() - d.t);
    if (d.dy > 120 || (d.dy > 30 && v > 0.5)) {
      el.style.transform = '';
      close(d.dy);
      return;
    }
    el.style.transition = '';
    el.style.transform = '';
    if (scrim.current) scrim.current.style.opacity = '';
    el.animate([{ transform: `translate3d(0, ${d.dy}px, 0)` }, { transform: 'none' }], { duration: 350, easing: SPRING });
  };

  const node = (
    <div ref={scrim} className="sheet-scrim" onClick={() => close()}>
      <div
        ref={ref}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <div className="sheet-head">
          <h2 className="display" style={{ margin: 0, fontSize: 'calc(19px * var(--fs))', flex: 1 }}>
            {title}
          </h2>
          {actions}
          <button className="icon-btn bare" type="button" aria-label="Закрыть" onClick={() => close()}>
            <Icon name="x" size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
  return typeof document === 'undefined' ? node : createPortal(node, document.body);
}

/**
 * Форма: на компьютере — на месте, на телефоне — за кнопкой «+» в окне
 * снизу. render получает done(): вызвать после сохранения, чтобы закрыть.
 */
export function PhoneForm({ title, fab, render }: { title: string; fab: string; render: (done: () => void, inSheet: boolean) => React.ReactNode }) {
  const phone = useIsPhone();
  const [open, setOpen] = useState(false);
  if (!phone) return <>{render(() => undefined, false)}</>;
  return (
    <>
      <Fab label={fab} onClick={() => setOpen(true)} />
      {open && (
        <Sheet title={title} onClose={() => setOpen(false)}>
          {render(() => setOpen(false), true)}
        </Sheet>
      )}
    </>
  );
}
