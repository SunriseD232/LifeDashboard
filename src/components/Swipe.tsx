'use client';

import { useEffect, useRef, useState } from 'react';
import { haptic, leave } from '@/lib/motion';
import { Icon } from './icons';

export interface SwipeAction {
  label: string;
  icon: string;
  tone?: 'danger' | 'warm';
  onClick: () => void;
}

const DONE_AT = 80;
const ACTION_W = 76;

/**
 * Свайп строки пальцем, как в Apple Напоминаниях: вправо — «Сделано»
 * (onRight), влево — открываются кнопки действий. Только касание: мышь и
 * прокрутка страницы не задевают (направление решаем по первым пикселям).
 * Всё то же есть и кнопками — свайп лишь короче. С клавиатуры те же кнопки
 * открывает Shift+F10 (или клавиша меню) на строке, Esc — закрывает.
 */
export default function Swipe({
  children,
  onRight,
  rightLabel = 'Сделано',
  rightIcon = 'check',
  actions = [],
}: {
  children: React.ReactNode;
  onRight?: () => void;
  rightLabel?: string;
  rightIcon?: string;
  actions?: SwipeAction[];
}) {
  // Сдвиг строки — прямо в стили (без перерисовки React на каждое движение
  // пальца: так свайп идёт ровно 60 кадров в секунду).
  const dxRef = useRef(0);
  const row = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const acts = useRef<HTMLDivElement>(null);
  const setDx = (v: number, drag = false) => {
    dxRef.current = v;
    const r = row.current;
    if (r) {
      r.style.transition = drag ? 'none' : '';
      r.style.transform = v ? `translate3d(${v}px, 0, 0)` : '';
    }
    const u = under.current;
    if (u) {
      u.style.opacity = String(v > 0 ? Math.min(1, v / (DONE_AT * 0.6)) : 0);
      u.style.setProperty('--p', String(Math.max(0, Math.min(1, v / DONE_AT))));
      if (v >= DONE_AT) u.dataset.armed = '';
      else delete u.dataset.armed;
    }
    const a = acts.current;
    if (a) {
      a.style.visibility = v < 0 ? 'visible' : 'hidden';
      a.style.setProperty('--p', String(Math.max(0, Math.min(1, -v / (width || 1)))));
    }
  };
  const [openLeft, setOpenLeft] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Тянули ли строку в этом касании — тогда следующий click не считается нажатием.
  const moved = useRef(false);
  const start = useRef<{ x: number; y: number; base: number; axis: 'x' | 'y' | null } | null>(null);
  const width = actions.length * ACTION_W;

  // Тап мимо открытых кнопок — закрыть.
  useEffect(() => {
    if (!openLeft) return;
    const close = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) {
        setOpenLeft(false);
        setDx(0);
      }
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [openLeft]);

  const down = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse') return;
    moved.current = false;
    start.current = { x: e.clientX, y: e.clientY, base: openLeft ? -width : 0, axis: null };
  };
  const move = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s) return;
    const mx = e.clientX - s.x;
    const my = e.clientY - s.y;
    if (!s.axis) {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      s.axis = Math.abs(mx) > Math.abs(my) ? 'x' : 'y';
      if (s.axis === 'x') {
        moved.current = true;
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {
          /* без захвата тоже работает, пока палец над строкой */
        }
      }
    }
    if (s.axis !== 'x') return;
    let next = s.base + mx;
    if (!onRight) next = Math.min(0, next);
    if (!actions.length) next = Math.max(0, next);
    const v = Math.max(-width - 24, Math.min(DONE_AT + 40, next));
    // Перешли порог «Сделано» (или вернулись) — короткий щелчок.
    if (onRight && (v >= DONE_AT) !== (dxRef.current >= DONE_AT)) haptic();
    setDx(v, true);
  };
  const up = () => {
    const s = start.current;
    start.current = null;
    if (!s || s.axis !== 'x') return;
    const dx = dxRef.current;
    if (dx >= DONE_AT && onRight) {
      // Строка уезжает вправо до конца и схлопывается — потом «Сделано».
      const done = onRight;
      setDx(box.current?.offsetWidth ?? 400);
      leave(
        box.current,
        () => {
          done();
          setDx(0);
          setOpenLeft(false);
        },
        { hold: 200 },
      );
      return;
    }
    const open = dx < -width / 2;
    setOpenLeft(open);
    setDx(open ? -width : 0);
  };

  const openByKey = () => {
    setOpenLeft(true);
    setDx(-width);
    // Кнопки станут видимыми только после перерисовки.
    requestAnimationFrame(() => box.current?.querySelector<HTMLElement>('.swipe-btn')?.focus());
  };
  const closeByKey = () => {
    setOpenLeft(false);
    setDx(0);
    box.current?.querySelector<HTMLElement>('.swipe-row button, .swipe-row input, .swipe-row a')?.focus();
  };

  return (
    <div
      ref={box}
      className="swipe"
      onKeyDown={(e) => {
        if (!actions.length) return;
        if ((e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
          e.preventDefault();
          openByKey();
        } else if (e.key === 'Escape' && openLeft) {
          e.preventDefault();
          e.stopPropagation();
          closeByKey();
        }
      }}
    >
      {onRight && (
        <div ref={under} className="swipe-under swipe-right" aria-hidden="true" style={{ opacity: 0 }}>
          <Icon name={rightIcon} size={20} />
          {rightLabel}
        </div>
      )}
      {actions.length > 0 && (
        <div ref={acts} className="swipe-under swipe-left" style={{ width, visibility: 'hidden' }}>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              className="swipe-btn"
              data-tone={a.tone}
              tabIndex={openLeft ? 0 : -1}
              onClick={() => {
                setOpenLeft(false);
                setDx(0);
                a.onClick();
              }}
            >
              <Icon name={a.icon} size={20} />
              {a.label}
            </button>
          ))}
        </div>
      )}
      <div
        ref={row}
        className="swipe-row"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClickCapture={(e) => {
          // Палец только что тянул строку — это не нажатие на галочку.
          if (moved.current || openLeft) {
            moved.current = false;
            e.preventDefault();
            e.stopPropagation();
            if (openLeft) {
              setOpenLeft(false);
              setDx(0);
            }
          }
        }}
      >
        {children}
      </div>
    </div>
  );
}
