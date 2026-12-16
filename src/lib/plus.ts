'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';

/**
 * Круглая «+» посередине нижнего меню (макет «Итог · Б»). По умолчанию она
 * открывает «Записать или спросить»; раздел может поставить своё действие —
 * например «Добавить продукт» в «Кухне» или «Новая тренировка» — через
 * usePlusAction. Действие живёт, пока раздел на экране.
 */
export interface PlusAction {
  /** Подпись для диктора: «Записать трату», «Новая тренировка»… */
  label: string;
  run: () => void;
}

let current: PlusAction | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

/** Поставить своё действие «+» на время показа раздела. null — как по умолчанию. */
export function usePlusAction(action: PlusAction | null) {
  const label = action?.label;
  // Последний обработчик — в ref: родитель часто передаёт новую функцию на
  // каждый рендер, а переставлять «+» из-за этого незачем.
  const run = useRef(action?.run);
  run.current = action?.run;
  useEffect(() => {
    if (!label) return;
    const mine: PlusAction = { label, run: () => run.current?.() };
    current = mine;
    emit();
    return () => {
      if (current === mine) {
        current = null;
        emit();
      }
    };
  }, [label]);
}

/** Текущее действие раздела (или null — тогда «Записать»). */
export function usePlusOverride(): PlusAction | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
    () => null,
  );
}
