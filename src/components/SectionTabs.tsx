'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useLayoutEffect, useRef } from 'react';
import { haptic, calm } from '@/lib/motion';
import { activeIndex, type BarItem } from '@/lib/superapp';

/** Где стояла белая «таблетка» в последний раз — у каждого раздела своя (переживает смену экрана). */
const lastPill = new Map<string, { x: number; w: number }>();

/**
 * Телефон: вкладки раздела в его цветной шапке («Дома / Купить / Готовить»).
 * Переход — replace: «Назад» уводит из раздела, а не листает вкладки.
 * Белая «таблетка» под выбранной вкладкой переезжает к новой пружиной.
 */
export default function SectionTabs({ items, label }: { items: BarItem[]; label: string }) {
  const path = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const router = useRouter();
  const active = activeIndex(items, path, search);
  const box = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const el = box.current;
    const p = pill.current;
    if (!el || !p) return;
    const place = () => {
      const btn = el.querySelectorAll<HTMLElement>('button')[active];
      if (!btn) {
        p.style.opacity = '0';
        return null;
      }
      const to = { x: btn.offsetLeft, w: btn.offsetWidth };
      p.style.opacity = '1';
      p.style.width = `${to.w}px`;
      p.style.transform = `translateX(${to.x}px)`;
      return to;
    };
    const from = lastPill.get(label);
    const to = place();
    if (!to) return;
    lastPill.set(label, to);
    if (from && to.w > 0 && (from.x !== to.x || from.w !== to.w) && !calm()) {
      // Только сдвиг и растяжение (на видеочипе): ширина стоит сразу новая,
      // а растяжение от левого края изображает старую.
      p.style.transformOrigin = '0 50%';
      p.animate([{ transform: `translateX(${from.x}px) scaleX(${from.w / to.w})` }, { transform: `translateX(${to.x}px)` }], { duration: 300, easing: 'cubic-bezier(0.2, 0.9, 0.25, 1)' });
    }
    // Шрифт догрузился, повернули телефон — встать ровно под кнопку.
    const ro = new ResizeObserver(() => {
      const t = place();
      if (t) lastPill.set(label, t);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, label]);

  return (
    <div ref={box} className="head-tabs" role="group" aria-label={label}>
      <span ref={pill} className="head-pill-bg" aria-hidden="true" />
      {items.map((t, i) => (
        <button
          key={t.href}
          type="button"
          aria-pressed={i === active}
          onClick={() => {
            if (i === active) return;
            haptic();
            router.replace(t.href, { scroll: false });
          }}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
