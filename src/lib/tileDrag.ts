'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { calm, SPRING, SPRING_SNAPPY } from './motion';

/** Новый порядок: id перенесли на место target (до него, если тянули вверх, после — если вниз). */
export function moveId(order: string[], id: string, target: string): string[] {
  const from = order.indexOf(id);
  const to = order.indexOf(target);
  if (from < 0 || to < 0 || from === to) return order;
  const next = order.filter((x) => x !== id);
  next.splice(to, 0, id);
  return next;
}

/**
 * Полный список плиток после перестановки видимых: видимые — в новом порядке,
 * скрытые (и денежные без «Денег») остаются там, где стояли относительно
 * соседей, — переставляем только места видимых.
 */
export function mergeOrder(all: string[], visibleNew: string[]): string[] {
  const vis = new Set(visibleNew);
  let k = 0;
  return all.map((id) => (vis.has(id) ? visibleNew[k++] : id));
}

const HOLD_MS = 400;
const SLOP = 8;
/** Следующая перестановка — только когда указатель ушёл хотя бы настолько, px. */
const STEP = 24;

/**
 * Перестановка плиток пальцем (и мышью): подержать плитку ~0,4 с — она
 * поднимается и едет за пальцем, остальные расступаются; отпустили — порядок
 * сохраняется. Сдвинули палец раньше — это прокрутка, плитку не трогаем.
 * Плитки — элементы с data-tid внутри grid.
 */
export function useTileDrag(grid: RefObject<HTMLElement>, ids: string[], onDrop: (order: string[]) => void) {
  const [order, setOrder] = useState<string[] | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const live = useRef<string[] | null>(null);
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const drop = useRef(onDrop);
  drop.current = onDrop;
  // Где стояли плитки до перестановки — соседи плавно переезжают на новые места.
  const before = useRef<Map<HTMLElement, DOMRect> | null>(null);
  const held = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (!was || calm()) return;
    was.forEach((r, slot) => {
      if (slot === held.current || !slot.isConnected) return;
      const now = slot.getBoundingClientRect();
      const dx = r.left - now.left;
      const dy = r.top - now.top;
      if (!dx && !dy) return;
      slot.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'none' }], { duration: 300, easing: SPRING_SNAPPY });
    });
  }, [order]);
  const snapshot = (el: HTMLElement) => {
    const m = new Map<HTMLElement, DOMRect>();
    el.querySelectorAll<HTMLElement>('[data-tid]').forEach((s) => m.set(s, s.getBoundingClientRect()));
    before.current = m;
  };

  useEffect(() => {
    const el = grid.current;
    if (!el) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let start: { x: number; y: number; id: string; slot: HTMLElement; pid: number; mouse: boolean } | null = null;
    let grab = { x: 0, y: 0 };
    let dragging = false;
    let moved = false;
    // Последняя перестановка: с какой плиткой и где был указатель. Сетка заполняет
    // промежутки, и сосед может остаться под указателем — без этого порядок прыгал бы туда-обратно.
    let last: { slot: HTMLElement | null; x: number; y: number } | null = null;

    const reset = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (start) {
        start.slot.style.translate = '';
        start.slot.classList.remove('dragging');
      }
      start = null;
      dragging = false;
      last = null;
      el.classList.remove('reordering');
    };
    const follow = (x: number, y: number) => {
      if (!start) return;
      const slot = start.slot;
      const cur = slot.style.translate.split(' ').map((v) => parseFloat(v) || 0);
      const r = slot.getBoundingClientRect();
      const left = r.left - (cur[0] ?? 0);
      const top = r.top - (cur[1] ?? 0);
      slot.style.translate = `${x - grab.x - left}px ${y - grab.y - top}px`;
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary || start) return;
      const slot = (e.target as HTMLElement).closest<HTMLElement>('[data-tid]');
      if (!slot || !el.contains(slot)) return;
      start = { x: e.clientX, y: e.clientY, id: slot.dataset.tid!, slot, pid: e.pointerId, mouse: e.pointerType === 'mouse' };
      moved = false;
      // Мышью — по сдвигу, без таймера: долгий клик по плитке или кнопке остаётся кликом.
      if (e.pointerType !== 'mouse') timer = setTimeout(lift, HOLD_MS);
    };
    // Поднять плитку: пальцем — после удержания, мышью — сразу, как только её повели.
    const lift = () => {
        if (!start || dragging) return;
        if (timer) clearTimeout(timer);
        timer = null;
        dragging = true;
        const r = start.slot.getBoundingClientRect();
        grab = { x: start.x - r.left, y: start.y - r.top };
        live.current = [...idsRef.current];
        setOrder(live.current);
        setDragId(start.id);
        start.slot.classList.add('dragging');
        el.classList.add('reordering');
        try {
          start.slot.setPointerCapture(start.pid);
        } catch {
          /* палец уже отпустили */
        }
        navigator.vibrate?.(12);
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.pid) return;
      if (!dragging) {
        if (Math.hypot(e.clientX - start.x, e.clientY - start.y) <= SLOP) return;
        // Мышью страницу не прокручивают — повели плитку, значит тащат. Пальцем это прокрутка.
        if (!start.mouse) return reset();
        lift();
      }
      moved = true;
      follow(e.clientX, e.clientY);
      // Под пальцем — другая плитка: встаём на её место.
      start.slot.style.pointerEvents = 'none';
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-tid]');
      start.slot.style.pointerEvents = '';
      if (last && under !== last.slot) last.slot = null;
      const again = !!last && (last.slot !== null || Math.hypot(e.clientX - last.x, e.clientY - last.y) < STEP);
      // Сосед, который ещё отъезжает после прошлой перестановки, — не цель: иначе
      // он под пальцем по старому месту, и плитка прыгает туда-обратно.
      const sliding = under?.getAnimations().some((a) => a.playState === 'running' && !(typeof CSSTransition !== 'undefined' && a instanceof CSSTransition));
      const r = under?.getBoundingClientRect();
      const inner = !!r && Math.abs(e.clientX - (r.left + r.width / 2)) < r.width * 0.3 && Math.abs(e.clientY - (r.top + r.height / 2)) < r.height * 0.3;
      if (under && under !== start.slot && !sliding && !again && inner && el.contains(under) && live.current) {
        const next = moveId(live.current, start.id, under.dataset.tid!);
        if (next !== live.current) {
          held.current = start.slot;
          last = { slot: under, x: e.clientX, y: e.clientY };
          snapshot(el);
          live.current = next;
          setOrder(next);
          // После перестановки плитка встала в другое место сетки — догоняем палец.
          const { clientX, clientY } = e;
          requestAnimationFrame(() => follow(clientX, clientY));
        }
      }
    };
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.pid) return;
      const was = dragging;
      const final = live.current;
      const slot = start.slot;
      const from = was ? slot.getBoundingClientRect() : null;
      reset();
      if (!was) return;
      // Отпущенная плитка мягко «садится» на своё место.
      if (from && !calm()) {
        requestAnimationFrame(() => {
          const to = slot.getBoundingClientRect();
          slot.animate(
            [{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(1.03)` }, { transform: 'none' }],
            { duration: 350, easing: SPRING },
          );
        });
      }
      // Отпустили после перетаскивания — это не нажатие на плитку.
      const eat = (c: Event) => {
        c.preventDefault();
        c.stopPropagation();
      };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, { capture: true }), 400);
      setDragId(null);
      setOrder(null);
      live.current = null;
      if (final && moved && final.join() !== idsRef.current.join()) drop.current(final);
    };
    const cancel = (e: PointerEvent) => {
      if (start && e.pointerId !== start.pid) return;
      const was = dragging;
      reset();
      if (was) {
        setDragId(null);
        setOrder(null);
        live.current = null;
      }
    };
    // Пока тянем — страница не прокручивается (touch-action посреди жеста не помогает).
    const touchMove = (e: TouchEvent) => {
      if (dragging) e.preventDefault();
    };
    // Долгое нажатие не открывает меню ссылки / контекстное меню.
    const menu = (e: Event) => {
      if (start) e.preventDefault();
    };
    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    el.addEventListener('touchmove', touchMove, { passive: false });
    el.addEventListener('contextmenu', menu);
    // Ссылки-плитки браузер сам тащит мышью (и отменяет наш жест) — не даём.
    const noNative = (e: Event) => e.preventDefault();
    el.addEventListener('dragstart', noNative);
    return () => {
      el.removeEventListener('dragstart', noNative);
      reset();
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      el.removeEventListener('touchmove', touchMove);
      el.removeEventListener('contextmenu', menu);
    };
  }, [grid]);

  return { order, dragId };
}
