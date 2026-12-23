'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { exerciseChoices, findExercises, setLabel, type ExerciseChoice, type Workout } from '@/lib/workouts';
import { normName } from '@/lib/kitchen';
import { Icon } from './icons';
import { Sheet, useIsPhone } from './Phone';

/**
 * Выбор упражнений для тренировки: список в окне снизу — сначала свои, недавние
 * первыми, ниже частые; поиск по словам. Можно отметить несколько сразу.
 * Свой список вместо <datalist>: на iPhone тот с экрана «Домой» не раскрывается.
 */
export default function ExercisePicker({
  w,
  exercises,
  workouts,
  onAdd,
  onGo,
  onClose,
}: {
  w: Workout;
  exercises: { id: string; name: string }[];
  workouts: Workout[];
  /** Добавить по порядку; вернуть названия, которые не сохранились. */
  onAdd: (names: string[]) => Promise<string[]>;
  /** Уже есть в тренировке — перейти к нему. */
  onGo: (exerciseId: string) => void;
  onClose: () => void;
}) {
  const phone = useIsPhone();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const all = useMemo(() => exerciseChoices(exercises, workouts, w), [exercises, workouts, w]);
  const found = findExercises(all, q);
  const name = q.trim().replace(/\s+/g, ' ').slice(0, 80);
  const has = (n: string) => picked.some((p) => normName(p) === normName(n));
  const exact = all.some((c) => normName(c.name) === normName(name));
  const mine = found.filter((c) => c.id);
  const common = found.filter((c) => !c.id);

  const toggle = (n: string) => {
    if (busy) return;
    setPicked((p) => (p.some((x) => normName(x) === normName(n)) ? p.filter((x) => normName(x) !== normName(n)) : [...p, n]));
    // Нашли и отметили — поиск снова пустой, сразу можно искать следующее.
    setQ('');
  };
  const press = (c: ExerciseChoice) => {
    if (c.here) onGo(c.id!);
    else toggle(c.name);
  };
  // Окно закрыли, не дождавшись: старый запрос не должен закрыть новое.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const add = async () => {
    if (busy || !picked.length) return;
    setBusy(true);
    const failed = await onAdd(picked);
    if (!alive.current) return;
    setBusy(false);
    if (failed.length) setPicked(failed);
    else onClose();
  };

  const row = (c: ExerciseChoice) => (
    <li key={c.id ?? c.name}>
      <button type="button" className="xp-row" aria-pressed={c.here ? undefined : has(c.name)} disabled={busy || (c.here && picked.length > 0)} onClick={() => press(c)}>
        <span>
          <b>{c.name}</b>
          {c.here ? <small>уже в тренировке{picked.length ? '' : ' — перейти'}</small> : c.last && <small>прошлый раз {setLabel(c.last)}</small>}
        </span>
        {!c.here && <i aria-hidden="true">{has(c.name) && <Icon name="check" size={16} strokeWidth={3} />}</i>}
      </button>
    </li>
  );

  return (
    <Sheet title="Добавить упражнения" onClose={onClose} focusField={!phone}>
      <div className="xp">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            // Enter выбирает, только когда выбор один; иначе — убираем клавиатуру, виден список.
            const free = found.filter((c) => !c.here);
            if (name && free.length === 1 && found.length === 1) {
              if (!has(free[0].name)) toggle(free[0].name);
            } else if (name && !found.length) {
              if (has(name)) setQ('');
              else toggle(name);
            }
            else (document.activeElement as HTMLElement | null)?.blur();
          }}
        >
          <input className="field" type="search" enterKeyHint="search" autoComplete="off" autoCorrect="off" maxLength={80} aria-label="Найти упражнение" placeholder="Найти или создать своё" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
        <div className="xp-list">
          {name && !exact && !has(name) && (
            <button type="button" className="xp-row xp-new" disabled={busy} onClick={() => toggle(name)}>
              <Icon name="plus" size={18} />
              <span>
                <b>Создать «{name}»</b>
              </span>
            </button>
          )}
          {mine.length > 0 && (
            <>
              <h3>Мои</h3>
              <ul>{mine.map(row)}</ul>
            </>
          )}
          {common.length > 0 && (
            <>
              <h3>Частые</h3>
              <ul>{common.map(row)}</ul>
            </>
          )}
        </div>
        {picked.length > 0 && (
          <div className="xp-picked" role="group" aria-label="Выбрано">
            {picked.map((n) => (
              <button key={n} type="button" className="chip" disabled={busy} aria-label={`Убрать «${n}» из выбранных`} onClick={() => setPicked(picked.filter((x) => x !== n))}>
                {n}
                <Icon name="x" size={12} />
              </button>
            ))}
          </div>
        )}
        <button className="btn btn-primary xp-go" type="button" disabled={busy || !picked.length} onClick={add}>
          {busy ? 'Добавляю…' : picked.length ? `Добавить (${picked.length})` : 'Отметьте упражнения'}
        </button>
      </div>
    </Sheet>
  );
}
