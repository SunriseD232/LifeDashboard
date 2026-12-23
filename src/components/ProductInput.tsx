'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { findProduct, findProducts, normName, type Product } from '@/lib/kitchen';
import { useApp } from './AppShell';
import { Icon } from './icons';

/**
 * Поле продукта с подсказками под ним. Свой список вместо <datalist>: на iPhone
 * тот с экрана «Домой» не раскрывается. Список встаёт под ближайшим родителем
 * с классом pi-anchor — на всю его ширину.
 *
 * Enter добавляет ровно то, что напечатано: строка выбирается только касанием
 * или стрелками, иначе «хлеб» мог бы стать другим продуктом.
 */
export default function ProductInput({
  id,
  value,
  onChange,
  onPick,
  onEnter,
  mark,
  addNew,
  label,
  className,
  placeholder,
}: {
  id?: string;
  value: string;
  onChange: (v: string) => void;
  onPick: (name: string) => void;
  /** Enter без выбранной строки; не задан — отправится форма. */
  onEnter?: () => void;
  /** Подпись справа; off — выбирать незачем (уже есть). */
  mark?: (p: Product) => { note: string; off?: boolean } | null;
  /** Последней строкой — «Добавить «…»», если такого продукта нет. */
  addNew?: boolean;
  label?: string;
  className?: string;
  placeholder?: string;
}) {
  const { data } = useApp();
  const products = data.kitchen.products;
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  // Выбранная стрелками строка — по названию: номер после обновления данных указал бы на другую.
  const [activeName, setActiveName] = useState<string | null>(null);
  const [height, setHeight] = useState(300);
  const [shield, setShield] = useState(false);

  const name = value.trim().replace(/\s+/g, ' ');
  const found = open && name ? findProducts(products, name) : [];
  const rows: { name: string; p: Product | null }[] = found.map((p) => ({ name: p.name, p }));
  if (open && addNew && name && !findProduct(products, name)) rows.push({ name, p: null });
  const shown = rows.length > 0;
  const off = (i: number) => !!(rows[i]?.p && mark?.(rows[i].p!)?.off);
  const active = activeName === null ? -1 : rows.findIndex((r, i) => r.name === activeName && !off(i));

  // Список — не ниже видимой части экрана: под клавиатурой строк не видно.
  useLayoutEffect(() => {
    if (!shown) return;
    const vv = window.visualViewport;
    const fit = (e?: Event) => {
      const box = list.current;
      const anchor = box?.closest('.pi-anchor');
      if (!box || !anchor) return;
      const top = vv?.offsetTop ?? 0;
      const bottom = top + (vv?.height ?? window.innerHeight);
      const room = () => bottom - box.getBoundingClientRect().top - 8;
      // Поле у самой клавиатуры — поднимаем его под шапку (короткая страница может и не сдвинуться).
      const lift = anchor.getBoundingClientRect().top - top - 76;
      if (e?.type !== 'scroll' && room() < Math.min(200, box.scrollHeight + 2) && lift > 0) window.scrollBy({ top: lift, behavior: 'instant' });
      setHeight(Math.max(96, Math.min(320, room())));
    };
    fit();
    vv?.addEventListener('resize', fit);
    window.addEventListener('scroll', fit, { passive: true });
    return () => {
      vv?.removeEventListener('resize', fit);
      window.removeEventListener('scroll', fit);
    };
  }, [shown, rows.length]);

  useEffect(() => {
    if (active >= 0) document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, listId]);

  // Второе касание подряд не должно попасть в строку, которая была под списком.
  useEffect(() => {
    if (!shield) return;
    const t = setTimeout(() => setShield(false), 350);
    return () => clearTimeout(t);
  }, [shield]);

  const pick = (i: number) => {
    if (!rows[i] || off(i)) return;
    setOpen(false);
    setActiveName(null);
    onPick(rows[i].name);
  };
  const move = (step: number) => {
    let i = active;
    do i += step;
    while (off(i));
    if (i < rows.length) setActiveName(rows[i]?.name ?? null);
  };

  return (
    <>
      <input
        id={id}
        className={className}
        placeholder={placeholder}
        aria-label={label}
        value={value}
        maxLength={60}
        autoComplete="off"
        enterKeyHint={onEnter ? 'next' : 'done'}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={shown}
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={shown && active >= 0 ? `${listId}-${active}` : undefined}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          setActiveName(null);
        }}
        // Убрали клавиатуру и вернулись — подсказки снова на месте; у готового названия не мешают.
        onFocus={() => {
          if (!findProduct(products, value)) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (shown) move(e.key === 'ArrowDown' ? 1 : -1);
            else setOpen(true);
          } else if (e.key === 'Escape' && shown) {
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === 'Enter') {
            if (shown && active >= 0) {
              e.preventDefault();
              pick(active);
            } else {
              setOpen(false);
              if (onEnter) {
                e.preventDefault();
                onEnter();
              }
            }
          }
        }}
      />
      <span className="sr-only" role="status">
        {shown ? `Подсказок: ${rows.length}` : ''}
      </span>
      {shown && (
        // Нажатие не забирает фокус у поля: клавиатура не прыгает, можно вводить дальше.
        <div ref={list} className="pi-list" id={listId} role="listbox" aria-label="Подсказки" style={{ maxHeight: height }} onMouseDown={(e) => e.preventDefault()}>
          {rows.map((r, i) => {
            const m = r.p ? mark?.(r.p) : null;
            const alias = r.p && !normName(r.p.name).includes(normName(name).split(' ')[0]) ? r.p.aliases.find((a) => normName(a).includes(normName(name).split(' ')[0])) : null;
            return (
              <button key={r.p?.id ?? 'new'} id={`${listId}-${i}`} type="button" role="option" tabIndex={-1} className="pi-row" aria-selected={i === active} aria-disabled={m?.off || undefined} onClick={() => {
                  if (off(i)) return;
                  setShield(true);
                  pick(i);
                }}>
                {!r.p && <Icon name="plus" size={16} />}
                <span className="pi-name">
                  {r.p ? r.name : `Добавить «${r.name}»`}
                  {alias && <small>{alias}</small>}
                </span>
                {m && <span className="pi-note">{m.note}</span>}
              </button>
            );
          })}
        </div>
      )}
      {shield && <div className="pi-shield" onMouseDown={(e) => e.preventDefault()} />}
    </>
  );
}
