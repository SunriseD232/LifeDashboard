'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { localDay, plural } from '@/lib/dates';
import { latestRecords, recordsIn, streakDays, weekCells, weekDone } from '@/lib/gymView';
import { GYM_STEPS, gymHeat } from '@/lib/heat';
import { WEEKDAY_SHORT, weekday } from '@/lib/recur';
import {
  beatTarget,
  recentDistinct,
  duration,
  lastTime,
  parseSet,
  personalBest,
  plannedFor,
  recordSetIds,
  setLabel,
  tonnage,
  weeklyBest,
  type Workout,
  type WorkoutExercise,
  type WorkoutSet,
} from '@/lib/workouts';
import { AiButton, useAiReady } from './Ai';
import { useApp } from './AppShell';
import Confirm from './Confirm';
import { Icon } from './icons';
import Empty from './Empty';
import ExercisePicker from './ExercisePicker';
import MonthHeat from './MonthHeat';
import SectionTabs from './SectionTabs';
import { GYM_TABS } from '@/lib/superapp';
import { Fab, Sheet, useIsPhone } from './Phone';

const WEEK = [1, 2, 3, 4, 5, 6, 0];
const fmtW = (n: number) => String(n).replace('.', ',');
/** Вес из поля ± шаг; пустое поле — свой вес, «+» начинает с шага. */
const bump = (v: string, step: number) => {
  const n = Math.round(((Number(v.replace(',', '.')) || 0) + step) * 100) / 100;
  return n > 0 ? fmtW(n) : '';
};

/** В поле веса — только цифры и запятая. */
const onlyNum = (v: string) => v.replace(/[^\d.,]/g, '');

/** «ср 1 окт» по местной дате. */
function dayShort(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  return `${WEEKDAY_SHORT[d.getDay()]} ${d.getDate()} ${d.toLocaleDateString('ru-RU', { month: 'short' }).replace('.', '')}`;
}

// ---------------------------------------------------------------- данные

/** Тренировки и правки: на экране — сразу, на сервере — следом. */
export function useGym() {
  const { data, mutate, reload, toast, now } = useApp();
  const gym = data.gym;
  const names = useMemo(() => new Map(gym.exercises.map((e) => [e.id, e.name])), [gym.exercises]);
  const records = useMemo(() => recordSetIds(gym.workouts), [gym.workouts]);
  const today = localDay(now);
  const active = gym.workouts.find((w) => !w.finished_at && w.day === today) ?? null;

  const editWorkout = (id: string, fn: (w: Workout) => Workout) => (d: typeof data) => ({
    ...d,
    gym: { ...d.gym, workouts: d.gym.workouts.map((w) => (w.id === id ? fn(w) : w)) },
  });

  const start = async (templateId?: string, title?: string): Promise<string | null> => {
    try {
      const r = await api<{ id: string }>('workouts', 'POST', { day: today, template_id: templateId, title });
      await reload();
      return r.id;
    } catch (e) {
      toast((e as Error).message);
      return null;
    }
  };

  return { gym, names, records, today, active, editWorkout, start, mutate, reload, toast, now };
}

// ---------------------------------------------------------------- правка записанного подхода

/** Окно «Подход 2»: вес, повторы, сохранить или удалить. */
function SetSheet({
  title,
  set,
  onSave,
  onDelete,
  onClose,
}: {
  title: string;
  set: WorkoutSet;
  /** was — каким подход был при открытии. Вернуть текст ошибки или null — сохранено, окно закроют снаружи. */
  onSave: (next: Pick<WorkoutSet, 'weight' | 'reps'>, was: WorkoutSet) => Promise<string | null>;
  onDelete: () => void;
  onClose: () => void;
}) {
  const phone = useIsPhone();
  const { toast } = useApp();
  const was = useRef(set);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const [weight, setWeight] = useState(set.weight === null ? '' : fmtW(set.weight));
  const [reps, setReps] = useState(String(set.reps));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const next = parseSet(weight, reps);

  const save = async () => {
    if (!next || sending.current) return;
    // После ошибки сохраняем в любом случае: правка могла дойти, а ответ — потеряться.
    if (!error && next.weight === set.weight && next.reps === set.reps) {
      onClose();
      return;
    }
    sending.current = true;
    setBusy(true);
    setError('');
    const err = await onSave(next, was.current);
    sending.current = false;
    if (alive.current) {
      setBusy(false);
      if (!err) return;
      setError(err);
      // Окно могло уже закрываться (анимация — до 0,4 с): тогда ошибку в нём не увидят.
      await new Promise((r) => setTimeout(r, 450));
    }
    // Окно закрыли, не дождавшись, — об ошибке всё равно надо сказать.
    if (err && !alive.current) toast(`${title} не исправлен. ${err}`);
  };

  const field = (label: string, value: string, set_: (v: string) => void, step: (dir: 1 | -1) => string, decimal: boolean, note: string, less: string, more: string) => (
    <div className="se-row" role="group" aria-label={label}>
      <button type="button" aria-label={less} disabled={busy} onClick={() => set_(step(-1))}>
        −
      </button>
      <label>
        <span className="sr-only">{label}</span>
        <input
          className="mono"
          inputMode={decimal ? 'decimal' : 'numeric'}
          enterKeyHint="done"
          autoComplete="off"
          placeholder="0"
          value={value}
          readOnly={busy}
          onFocus={(ev) => ev.target.select()}
          onChange={(ev) => set_(decimal ? onlyNum(ev.target.value) : ev.target.value.replace(/\D/g, ''))}
        />
        <small>{note}</small>
      </label>
      <button type="button" aria-label={more} disabled={busy} onClick={() => set_(step(1))}>
        +
      </button>
    </div>
  );

  return (
    <Sheet title={title} onClose={onClose} focusField={!phone}>
      <form
        className="se"
        onSubmit={(ev) => {
          ev.preventDefault();
          save();
        }}
      >
        {field('Вес, кг', weight, setWeight, (d) => bump(weight, 2.5 * d), true, weight.trim() ? 'кг' : 'свой вес', 'Вес меньше на 2,5 кг', 'Вес больше на 2,5 кг')}
        {field('Повторы', reps, setReps, (d) => String(Math.max(1, (Number(reps) || 0) + d)), false, 'повторы', 'Меньше повторов', 'Больше повторов')}
        {error && (
          <p className="se-error" role="alert">
            {error}
          </p>
        )}
        <button className="btn btn-primary" type="submit" disabled={!next || busy}>
          {busy ? 'Сохраняю…' : next ? 'Сохранить' : 'Проверьте вес и повторы'}
        </button>
        <button className="btn btn-danger-ghost" type="button" disabled={busy} onClick={onDelete}>
          <Icon name="trash" size={18} />
          Удалить подход
        </button>
      </form>
    </Sheet>
  );
}

// ---------------------------------------------------------------- упражнение в тренировке

function ExerciseCard({ w, e, onLogged, onRemove }: { w: Workout; e: WorkoutExercise; onLogged: () => void; onRemove: () => void }) {
  const { gym, names, records, editWorkout, mutate, reload, toast } = useGym();
  const last = lastTime(gym.workouts, e.exercise_id, w);
  const plan = w.template_id ? gym.templates.find((t) => t.id === w.template_id)?.plan.find((p) => p.exercise_id === e.exercise_id) : undefined;
  // Тот же по счёту подход в прошлый раз — с ним и сравниваем («побей прошлый раз»).
  const lastSets = last?.sets ?? [];
  const ref = lastSets[e.sets.length] ?? lastSets[lastSets.length - 1] ?? null;
  const target = ref ? beatTarget(ref) : null;
  const prev = e.sets[e.sets.length - 1] ?? ref ?? last?.best ?? null;
  // Поля — как в прошлом подходе (или прошлой тренировке), иначе по плану шаблона.
  const [weight, setWeight] = useState(prev ? (prev.weight === null ? '' : fmtW(prev.weight)) : plan?.weight ? fmtW(plan.weight) : '');
  const [reps, setReps] = useState(String(prev?.reps ?? plan?.reps ?? 8));
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const name = names.get(e.exercise_id) ?? 'Упражнение';

  // Что запишет кнопка; null — поля заполнены не так.
  const next = parseSet(weight, reps);
  const fill = (s: { weight: number | null; reps: number }) => {
    setWeight(s.weight === null ? '' : fmtW(s.weight));
    setReps(String(s.reps));
  };

  const submit = async () => {
    // Сеть в зале медленная: второе нажатие не должно записать подход дважды.
    if (!next || sending.current) return;
    const body = next;
    sending.current = true;
    setBusy(true);
    try {
      const r = await api<{ id: string }>(`workout-exercises/${e.id}/sets`, 'POST', body);
      const s: WorkoutSet = { id: r.id, weight: body.weight, reps: body.reps };
      mutate(
        editWorkout(w.id, (x) => ({ ...x, exercises: x.exercises.map((y) => (y.id === e.id ? { ...y, sets: [...y.sets, s] } : y)) })),
        async () => {},
      );
      onLogged();
    } catch (err) {
      toast((err as Error).message);
      // Подход мог записаться, а ответ — потеряться: перечитываем, чтобы не записать дважды.
      await reload();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  // Какой подход правят. Ищем по id: после перечитывания его может уже не быть.
  // Объект, а не id: запоздалое закрытие прошлого окна не должно закрыть новое.
  const [editing, setEditing] = useState<{ id: string } | null>(null);
  const editIdx = editing ? e.sets.findIndex((s) => s.id === editing.id) : -1;
  const closeEdit = () => setEditing((cur) => (cur === editing ? null : cur));
  // Что в полях и какой подход последний — на момент ответа сервера, а не нажатия.
  const latest = useRef({ next, lastId: '' });
  latest.current = { next, lastId: e.sets[e.sets.length - 1]?.id ?? '' };

  const saveSet = async (s: WorkoutSet, to: Pick<WorkoutSet, 'weight' | 'reps'>, was: WorkoutSet): Promise<string | null> => {
    try {
      await api(`workout-sets/${s.id}`, 'PATCH', { weight: to.weight, reps: to.reps });
    } catch (err) {
      // Правка могла дойти, а ответ — потеряться: покажем, как на сервере. Повторить безопасно.
      await reload();
      if ((err as { status?: number }).status === 404) {
        toast('Этого подхода уже нет: его удалили.');
        closeEdit();
        return null;
      }
      return (err as Error).message;
    }
    mutate(
      editWorkout(w.id, (x) => ({
        ...x,
        exercises: x.exercises.map((y) => (y.id === e.id ? { ...y, sets: y.sets.map((z) => (z.id === s.id ? { ...z, ...to } : z)) } : y)),
      })),
      async () => {},
    );
    // Поля следующего подхода повторяли ошибку — исправляем и их, если их не меняли.
    const { next: draft, lastId } = latest.current;
    if (s.id === lastId && draft && draft.weight === was.weight && draft.reps === was.reps) fill(to);
    closeEdit();
    return null;
  };

  const removeSet = (s: WorkoutSet) =>
    mutate(
      editWorkout(w.id, (x) => ({ ...x, exercises: x.exercises.map((y) => (y.id === e.id ? { ...y, sets: y.sets.filter((z) => z.id !== s.id) } : y)) })),
      () => api(`workout-sets/${s.id}`, 'DELETE'),
    );

  const lastSet = e.sets[e.sets.length - 1];
  return (
    <>
    <section className={`ex-card${w.finished_at ? '' : ' ex-live'}`} aria-label={name}>
      <div className="ex-top" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 'calc(16px * var(--fs))', flex: 1, minWidth: 0 }}>{name}</h3>
        <button className="icon-btn bare" type="button" style={{ width: 32, height: 32 }} aria-label={`Убрать «${name}»`} onClick={onRemove}>
          <Icon name="x" size={16} />
        </button>
      </div>
      {(plan || last) && (
        <span className="ex-sub" style={{ fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)', marginTop: -6 }}>
          {plan && `план ${plan.sets} × ${plan.reps}${plan.weight ? ` по ${fmtW(plan.weight)} кг` : ''}`}
          {plan && last && ' · '}
          {last && `прошлый раз ${setLabel(last.best)}`}
        </span>
      )}
      <div className="ex-sets">
      {e.sets.length > 0 && (
        <div className="set head" aria-hidden="true">
          <span>Подх.</span>
          <span>Вес</span>
          <span>Повт.</span>
          <span />
        </div>
      )}
      {e.sets.map((s, i) => {
        const rec = records.has(s.id);
        return (
          <button
            key={s.id}
            type="button"
            className={`set set-edit${rec ? ' rec' : ''}`}
            aria-label={`Подход ${i + 1}: ${setLabel(s)}${rec ? ', рекорд' : ''}. Изменить`}
            onClick={() => setEditing({ id: s.id })}
          >
            <span className="mono" style={{ color: 'var(--muted)' }}>
              {i + 1}
            </span>
            <span className="mono set-w" style={{ fontWeight: 500 }}>
              {s.weight === null ? 'свой вес' : `${fmtW(s.weight)} кг`}
            </span>
            <span className="mono set-r">× {s.reps}</span>
            <span style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 4 }}>
              {rec && (
                <span className="chip chip-warm" title="Лучше, чем было раньше">
                  <Icon name="trophy" size={14} />
                  рекорд
                </span>
              )}
              {!rec && lastSets[i] && lastSets[i].weight === s.weight && lastSets[i].reps === s.reps && <span className="set-same gym-m">как прошлый</span>}
              <span className="set-pen" aria-hidden="true">
                <Icon name="edit" size={16} />
              </span>
            </span>
          </button>
        );
      })}
      {!w.finished_at && ref && target && (
        <div className="set plan gym-m">
          <span className="mono" style={{ color: 'var(--muted)' }}>
            {e.sets.length + 1}
          </span>
          <span className="mono set-plan">{setLabel(target)}</span>
          <span className="set-goal">цель · побей {ref.reps}</span>
        </div>
      )}
      </div>
      {!w.finished_at && (
        <form
          className="set new"
          onSubmit={(ev) => {
            ev.preventDefault();
            submit();
          }}
        >
          <span className="mono" style={{ color: 'var(--muted)' }}>
            {e.sets.length + 1}
          </span>
          <label className="sr-only" htmlFor={`w-${e.id}`}>
            Вес, кг
          </label>
          <input id={`w-${e.id}`} className="field mono" inputMode="decimal" placeholder="свой" value={weight} onChange={(ev) => setWeight(onlyNum(ev.target.value))} />
          <label className="sr-only" htmlFor={`r-${e.id}`}>
            Повторы
          </label>
          <input id={`r-${e.id}`} className="field mono" inputMode="numeric" value={reps} onChange={(ev) => setReps(ev.target.value.replace(/\D/g, ''))} />
          <button className="btn btn-primary" type="submit" disabled={!next || busy} aria-label={`Записать подход: ${name}`} style={{ padding: '6px 10px' }}>
            <Icon name="check" size={18} />
          </button>
        </form>
      )}
      {!w.finished_at && (
        <div className="ex-steps">
          <div className="ex-step" role="group" aria-label="Вес">
            <button type="button" aria-label="Вес меньше на 2,5 кг" onClick={() => setWeight(bump(weight, -2.5))}>
              −
            </button>
            <span className="mono hide-phone">{weight.trim() ? `${weight} кг` : 'свой вес'}</span>
            <label className="ex-val gym-m">
              <span className="sr-only">Вес, кг</span>
              <input className="mono" inputMode="decimal" placeholder="0" value={weight} onFocus={(ev) => ev.target.select()} onChange={(ev) => setWeight(onlyNum(ev.target.value))} />
              <small>{weight.trim() ? 'кг' : 'свой вес'}</small>
            </label>
            <button type="button" aria-label="Вес больше на 2,5 кг" onClick={() => setWeight(bump(weight, 2.5))}>
              +
            </button>
          </div>
          <div className="ex-step" role="group" aria-label="Повторы">
            <button type="button" aria-label="Меньше повторов" onClick={() => setReps(String(Math.max(1, (Number(reps) || 1) - 1)))}>
              −
            </button>
            <span className="mono hide-phone">× {reps || '—'}</span>
            <label className="ex-val gym-m">
              <span className="sr-only">Повторы</span>
              <input className="mono" inputMode="numeric" value={reps} onFocus={(ev) => ev.target.select()} onChange={(ev) => setReps(ev.target.value.replace(/\D/g, ''))} />
              <small>повт.</small>
            </label>
            <button type="button" aria-label="Больше повторов" onClick={() => setReps(String((Number(reps) || 0) + 1))}>
              +
            </button>
          </div>
        </div>
      )}
      {!w.finished_at && (ref || lastSet) && (
        <div className="ex-quick" style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
          {ref && target && (
            <span className="ex-goal" title="Цель — немного лучше, чем этот же подход в прошлый раз">
              прошлый раз {setLabel(ref)} · цель {setLabel(target)}
            </span>
          )}
          {ref && (
            <button className="chip" type="button" onClick={() => fill(ref)}>
              Как прошлый
            </button>
          )}
          {target && (
            <button
              className="chip chip-on"
              type="button"
              onClick={() => fill(target)}
            >
              Побить
              <span className="gym-m">
                {target.weight === null ? '' : `${fmtW(target.weight)} × `}
                {target.weight === null ? `× ${target.reps}` : target.reps}
              </span>
            </button>
          )}
          {lastSet && !ref && (
            <button className="chip" type="button" onClick={() => fill(lastSet)}>
              Как подход {e.sets.length}: {setLabel(lastSet)}
            </button>
          )}
        </div>
      )}
      {!w.finished_at && (
        <button
          className="ex-log gym-m"
          type="button"
          disabled={!next || busy}
          onClick={() => {
            // Клавиатура закрывается: видно записанный подход, а новое число не допишется к старому.
            (document.activeElement as HTMLElement | null)?.blur();
            submit();
          }}
        >
          {busy ? 'Записываю…' : next ? `Записать ${setLabel(next)}` : 'Проверьте вес и повторы'}
        </button>
      )}
    </section>
    {editing && editIdx >= 0 && (
      <SetSheet
        key={editing.id}
        title={`${name}: подход ${editIdx + 1}`}
        set={e.sets[editIdx]}
        onSave={(to, was) => saveSet(e.sets[editIdx], to, was)}
        onDelete={() => {
          setEditing(null);
          removeSet(e.sets[editIdx]);
        }}
        onClose={closeEdit}
      />
    )}
    </>
  );
}

// ---------------------------------------------------------------- тренировка

/** Обычный отдых между подходами — на него рассчитано кольцо таймера. */
const REST_S = 90;

function WorkoutView({ w, onBack, onDeleted }: { w: Workout; onBack: () => void; onDeleted: () => void }) {
  const { gym, names, editWorkout, mutate, reload, toast, now } = useGym();
  const [picking, setPicking] = useState(false);
  const [drop, setDrop] = useState<WorkoutExercise | null>(null);
  const [lastAt, setLastAt] = useState<number | null>(null);
  const [tick, setTick] = useState(0);
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState<number[] | null>(null);
  const phone = useIsPhone();
  // Идёт ли тренировка «в зале» (телефон): в шапке бежит время тренировки.
  const live = phone && !w.finished_at;

  // Таймер отдыха: секунды с последнего записанного подхода.
  useEffect(() => {
    if (lastAt === null && !live) return;
    const t = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [lastAt, live]);
  const rest = lastAt === null ? null : Math.floor((Date.now() - lastAt) / 1000);
  void tick;

  /** Добавить упражнения по порядку; вернуть те, что не сохранились. */
  const addExercises = async (list: string[]): Promise<string[]> => {
    let done = 0;
    let error: string | null = null;
    for (const name of list) {
      try {
        await api(`workouts/${w.id}/exercises`, 'POST', { name });
        done++;
      } catch (e) {
        error = (e as Error).message;
        break;
      }
    }
    // И при ошибке: запрос мог дойти, а ответ потеряться — покажем, как на самом деле.
    await reload();
    if (done) setIdx(w.exercises.length);
    if (error) toast(error);
    return list.slice(done);
  };

  const removeExercise = (e: WorkoutExercise) =>
    mutate(
      editWorkout(w.id, (x) => ({ ...x, exercises: x.exercises.filter((y) => y.id !== e.id) })),
      () => api(`workout-exercises/${e.id}`, 'DELETE'),
    );
  const askRemove = (e: WorkoutExercise) => (e.sets.length ? setDrop(e) : removeExercise(e));

  const finish = (finished: boolean) =>
    mutate(
      editWorkout(w.id, (x) => ({ ...x, finished_at: finished ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null })),
      () => api(`workouts/${w.id}`, 'PATCH', { finished }),
    );

  const saveTemplate = async (weekdays: number[]) => {
    try {
      await api('workout-templates', 'POST', { from_workout: w.id, weekdays });
      setSaving(null);
      await reload();
      toast('Шаблон сохранён');
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const sets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
  // В зале на телефоне — по одному упражнению на экран, листаем кнопками.
  const focus = phone && !w.finished_at && w.exercises.length > 0;
  // Вернулись в тренировку — к упражнению, где записан последний подход.
  const [idx, setIdx] = useState(() => Math.max(0, w.exercises.map((e) => e.sets.length > 0).lastIndexOf(true)));
  const cur = Math.min(idx, w.exercises.length - 1);
  // Выбранное упражнение — в видимую часть строки (саму страницу не прокручиваем).
  const nav = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = nav.current;
    const el = row?.children[cur] as HTMLElement | undefined;
    if (row && el) row.scrollLeft += el.getBoundingClientRect().left - row.getBoundingClientRect().left - (row.clientWidth - el.offsetWidth) / 2;
  }, [cur, sets, w.exercises.length, focus]);
  const exName_ = (i: number) => names.get(w.exercises[i]?.exercise_id) ?? 'Упражнение';

  // Шапка «В зале»: название упражнения и «прошлый раз, пн: 80×6 · 80×6».
  const curEx = live && w.exercises.length ? w.exercises[cur] : null;
  const curLast = curEx ? lastTime(gym.workouts, curEx.exercise_id, w) : null;
  const short = (x: { weight: number | null; reps: number }) => (x.weight === null ? `×${x.reps}` : `${fmtW(x.weight)}×${x.reps}`);
  // Время тренировки «м:сс» (с часами — «ч:мм:сс»); тик раз в секунду.
  void tick;
  const elapsedSec = Math.max(0, Math.floor((Date.now() - Date.parse(w.started_at.replace(' ', 'T') + 'Z')) / 1000));
  const elapsed = `${elapsedSec >= 3600 ? `${Math.floor(elapsedSec / 3600)}:` : ''}${String(Math.floor((elapsedSec % 3600) / 60)).padStart(elapsedSec >= 3600 ? 2 : 1, '0')}:${String(elapsedSec % 60).padStart(2, '0')}`;

  const menu = (
    <details className="menu">
      <summary className="icon-btn" aria-label="Ещё действия с тренировкой">
        <Icon name="dots" />
      </summary>
      <div className="menu-list">
        <button
          type="button"
          disabled={!w.exercises.length}
          onClick={(e) => {
            (e.currentTarget.closest('details') as HTMLDetailsElement).open = false;
            setSaving([]);
          }}
        >
          Сохранить как шаблон
        </button>
        {curEx && (
          <button
            type="button"
            onClick={(e) => {
              (e.currentTarget.closest('details') as HTMLDetailsElement).open = false;
              askRemove(curEx);
            }}
          >
            Убрать упражнение
          </button>
        )}
        <button
          type="button"
          onClick={(e) => {
            (e.currentTarget.closest('details') as HTMLDetailsElement).open = false;
            setConfirm(true);
          }}
        >
          Удалить тренировку
        </button>
      </div>
    </details>
  );
  const Wrap = phone ? 'div' : 'article';

  return (
    <Wrap className={phone ? 'gym-live' : 'card'} data-live={live || undefined} style={phone ? undefined : { gap: 16 }}>
      {phone && (
        <div className="page-head gym-live-head">
          <div className="gym-live-bar">
            <button className="head-round" type="button" aria-label="Назад к журналу" onClick={onBack}>
              <Icon name="back" size={18} />
            </button>
            <span className="mono gym-live-count">
              {w.finished_at ? duration(w.started_at, w.finished_at) : elapsed}
            </span>
            {w.finished_at ? (
              <button className="gym-live-end" type="button" onClick={() => finish(false)}>
                Продолжить
              </button>
            ) : (
              <button className="gym-live-end" type="button" onClick={() => finish(true)}>
                Завершить
              </button>
            )}
          </div>
          <div className="gym-live-title">
            <h1 className="h1 display">{curEx ? exName_(cur) : w.title}</h1>
            {menu}
          </div>
          <div className="gym-live-sub">
            {curEx
              ? curLast && `прошлый раз, ${WEEKDAY_SHORT[weekday(curLast.day)]}: ${curLast.sets.map(short).join(' · ')}`
              : `${dayShort(w.day)}${tonnage(w) > 0 ? ` · тоннаж ${tonnage(w).toLocaleString('ru-RU')} кг` : ''}${sets > 0 ? ` · ${plural(sets, 'подход', 'подхода', 'подходов')}` : ''}`}
          </div>
        </div>
      )}
      <div className="hide-phone" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
        <button className="icon-btn bare only-mobile" type="button" aria-label="Назад к журналу" onClick={onBack}>
          <Icon name="back" />
        </button>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}>
          <h2 className="display" style={{ margin: 0, fontSize: 'calc(26px * var(--fs))' }}>
            {w.title}
          </h2>
          <div style={{ fontSize: 'calc(14px * var(--fs))', color: 'var(--muted)' }}>
            {dayShort(w.day)} · {w.finished_at ? duration(w.started_at, w.finished_at) : `идёт ${duration(w.started_at, null, now)}`}
            {tonnage(w) > 0 && ` · тоннаж ${tonnage(w).toLocaleString('ru-RU')} кг`}
            {sets > 0 && ` · ${plural(sets, 'подход', 'подхода', 'подходов')}`}
          </div>
        </div>
        {w.finished_at ? (
          <button className="btn btn-ghost" type="button" onClick={() => finish(false)}>
            Продолжить
          </button>
        ) : (
          <button className="btn btn-primary" type="button" onClick={() => finish(true)}>
            <Icon name="check" size={18} />
            Завершить
          </button>
        )}
        {menu}
      </div>

      {saving && (
        <div className="added-box" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
          <span>Шаблон «{w.title}». В какие дни предлагать на главной?</span>
          <div role="group" aria-label="Дни недели" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {WEEK.map((d) => (
              <button
                key={d}
                type="button"
                className="chip"
                aria-pressed={saving.includes(d)}
                onClick={() => setSaving(saving.includes(d) ? saving.filter((x) => x !== d) : [...saving, d])}
              >
                {WEEKDAY_SHORT[d]}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary" type="button" onClick={() => saveTemplate(saving)}>
              Сохранить шаблон
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setSaving(null)}>
              Отмена
            </button>
          </div>
        </div>
      )}

      {rest !== null && !w.finished_at && (
        <div className="rest hide-phone" role="timer" aria-live="off">
          <Icon name="timer" size={18} />
          Отдых {Math.floor(rest / 60)}:{String(rest % 60).padStart(2, '0')}
        </div>
      )}

      {w.exercises.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>Добавьте первое упражнение.</p>}
      {focus && w.exercises.length > 1 && (
        <div className="ex-nav" ref={nav} role="group" aria-label="Упражнения">
          {w.exercises.map((e, i) => (
            <button key={e.id} type="button" aria-current={i === cur ? 'true' : undefined} onClick={() => setIdx(i)}>
              <span>{exName_(i)}</span>
              {e.sets.length > 0 && <small aria-label={plural(e.sets.length, 'подход', 'подхода', 'подходов')}>{e.sets.length}</small>}
            </button>
          ))}
        </div>
      )}
      {/* Остальные упражнения спрятаны, а не убраны: введённый вес не теряется при переходе. */}
      {w.exercises.map((e, i) => (
        <div key={e.id} id={`ex-${e.exercise_id}`} style={{ display: focus && i !== cur ? 'none' : 'contents' }}>
          <ExerciseCard w={w} e={e} onLogged={() => setLastAt(Date.now())} onRemove={() => askRemove(e)} />
        </div>
      ))}
      {/* Отдых и следующее упражнение — тёмной плашкой внизу. */}
      {live && rest !== null && (
        <div className={`rest-bar${rest >= REST_S - 3 && rest < REST_S ? ' ending' : ''}${rest >= REST_S ? ' over' : ''}`} role="timer" aria-live="off">
          {/* Кольцо убывает за обычный отдых (1,5 мин); последние 3 секунды — пульсирует. */}
          <svg key={lastAt} className="rest-ring" viewBox="0 0 44 44" aria-hidden="true" style={{ ['--rest' as string]: `${REST_S}s` }}>
            <circle cx="22" cy="22" r="19" />
            <circle cx="22" cy="22" r="19" pathLength="100" />
          </svg>
          <span style={{ flex: 1 }}>
            <small>отдых</small>
            <b className="mono">
              {Math.floor(rest / 60)}:{String(rest % 60).padStart(2, '0')}
            </b>
          </span>
          {cur < w.exercises.length - 1 && (
            <button type="button" onClick={() => setIdx(cur + 1)}>
              {exName_(cur + 1)} ›
            </button>
          )}
        </div>
      )}

      <button className={`btn ${w.exercises.length ? 'btn-ghost' : 'btn-primary'} ex-add`} type="button" onClick={() => setPicking(true)}>
        <Icon name="plus" size={18} />
        Добавить упражнение
      </button>
      {picking && (
        <ExercisePicker
          w={w}
          exercises={gym.exercises}
          workouts={gym.workouts}
          onAdd={addExercises}
          onGo={(id) => {
            setIdx(w.exercises.findIndex((e) => e.exercise_id === id));
            setPicking(false);
            if (!focus) document.getElementById(`ex-${id}`)?.firstElementChild?.scrollIntoView({ block: 'center' });
          }}
          onClose={() => setPicking(false)}
        />
      )}
      {drop && (
        <Confirm
          title={`Убрать «${names.get(drop.exercise_id) ?? 'Упражнение'}»?`}
          text={`Из тренировки удалятся и ${plural(drop.sets.length, 'подход', 'подхода', 'подходов')}.`}
          action="Убрать"
          onCancel={() => setDrop(null)}
          onConfirm={() => {
            setDrop(null);
            removeExercise(drop);
          }}
        />
      )}

      {confirm && (
        <Confirm
          title={`Удалить тренировку «${w.title}»?`}
          text="Удалятся все её подходы."
          action="Удалить"
          onCancel={() => setConfirm(false)}
          onConfirm={async () => {
            setConfirm(false);
            try {
              await api(`workouts/${w.id}`, 'DELETE');
              await reload();
              onDeleted();
            } catch (e) {
              toast((e as Error).message);
            }
          }}
        />
      )}
    </Wrap>
  );
}

// ---------------------------------------------------------------- прогресс

/** Совет по упражнению от ИИ — по журналу подходов. */
function Advice({ exerciseId }: { exerciseId: string }) {
  const { toast } = useApp();
  const ready = useAiReady();
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!ready) return null;
  return (
    <>
      {text && <p className="added-box" style={{ fontWeight: 400, lineHeight: 1.55, margin: 0 }}>{text}</p>}
      <AiButton
        busy={busy}
        style={{ alignSelf: 'flex-start' }}
        onClick={async () => {
          setBusy(true);
          try {
            setText((await api<{ text: string }>('ai/workout-advice', 'POST', { exercise_id: exerciseId })).text);
          } catch (e) {
            toast((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {text ? 'Ещё совет' : 'Совет тренера'}
      </AiButton>
    </>
  );
}

function Progress() {
  const { gym, names, today } = useGym();
  const used = [...new Set(gym.workouts.flatMap((w) => w.exercises.filter((e) => e.sets.some((s) => s.weight !== null)).map((e) => e.exercise_id)))];
  const [ex, setEx] = useState<string>(used[0] ?? '');
  const id = used.includes(ex) ? ex : used[0];
  // Подходов с весом ещё нет — и показывать нечего.
  if (!id) return null;
  const weeks = weeklyBest(gym.workouts, id, today, 10);
  const vals = weeks.map((w) => w.weight).filter((x): x is number => x !== null);
  const max = Math.max(...vals);
  const min = Math.min(...vals);
  const pb = personalBest(gym.workouts, id);
  const firstVal = vals[0];
  const lastVal = vals[vals.length - 1];
  const delta = vals.length > 1 ? Math.round((lastVal - firstVal) * 100) / 100 : null;

  return (
    <section className="card" aria-labelledby="pr-title">
      <h2 className="card-title display" id="pr-title">
        <Icon name="chart" />
        Прогресс
      </h2>
      <label className="sr-only" htmlFor="pr-ex">
        Упражнение
      </label>
      <select id="pr-ex" className="field" value={id} onChange={(e) => setEx(e.target.value)}>
        {used.map((u) => (
          <option key={u} value={u}>
            {names.get(u)}
          </option>
        ))}
      </select>
      <div style={{ display: 'flex', gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--muted)' }}>Рекорд</div>
          <div className="display" style={{ fontSize: 'calc(24px * var(--fs))', fontWeight: 700 }}>
            {pb ? setLabel(pb) : '—'}
          </div>
        </div>
        {delta !== null && (
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--muted)' }}>За 10 недель</div>
            <div className="display" style={{ fontSize: 'calc(24px * var(--fs))', fontWeight: 700, color: delta > 0 ? 'var(--accent-ink)' : undefined }}>
              {delta > 0 ? '+' : ''}
              {fmtW(delta)} кг
            </div>
          </div>
        )}
      </div>
      <div className="bars" role="img" aria-label={`Лучший вес по неделям: ${weeks.map((w) => (w.weight === null ? 'нет' : `${fmtW(w.weight)} кг`)).join(', ')}`}>
        {weeks.map((w, i) => {
          const h = w.weight === null ? 0 : max === min ? 70 : 20 + ((w.weight - min) / (max - min)) * 80;
          return (
            <div key={w.week} className="bar-col">
              <span className="mono">{w.weight === null ? '' : fmtW(w.weight)}</span>
              <i style={{ height: `${h}%`, background: i === weeks.length - 1 ? 'var(--accent)' : 'var(--bar-soft)' }} />
              {/* Подпись — у каждой третьей недели и у последней, иначе не влезают. */}
              <span className="mono">{i % 3 === 0 || i === weeks.length - 1 ? `${Number(w.week.slice(8))}.${w.week.slice(5, 7)}` : ''}</span>
            </div>
          );
        })}
      </div>
      <p style={{ margin: 0, fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>Лучший вес за неделю. Подписи — понедельник недели.</p>
      <Advice key={id} exerciseId={id} />
    </section>
  );
}

// ---------------------------------------------------------------- шаблоны

function Templates({ onStarted }: { onStarted: (id: string) => void }) {
  const { gym, names, mutate, start, today } = useGym();
  const planned = plannedFor(gym.templates, today);
  if (!gym.templates.length) return null;
  return (
    <section className="card" aria-labelledby="tpl-title" style={{ gap: 10 }}>
      <h2 className="card-title display" id="tpl-title">
        Шаблоны
      </h2>
      {gym.templates.map((t) => (
        <div key={t.id} style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 10, borderBottom: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontWeight: 600, flex: 1 }}>
              {t.title}
              {planned?.id === t.id && <span className="badge" style={{ marginLeft: 6 }}>сегодня</span>}
            </span>
            <button className="btn btn-ghost" type="button" style={{ minHeight: 36, padding: '4px 10px' }} onClick={async () => {
              const id = await start(t.id);
              if (id) onStarted(id);
            }}>
              Начать
            </button>
            <button
              className="icon-btn bare"
              type="button"
              aria-label={`Удалить шаблон «${t.title}»`}
              onClick={() => mutate((d) => ({ ...d, gym: { ...d.gym, templates: d.gym.templates.filter((x) => x.id !== t.id) } }), () => api(`workout-templates/${t.id}`, 'DELETE'))}
            >
              <Icon name="trash" size={16} />
            </button>
          </div>
          <span style={{ fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>{t.plan.map((p) => names.get(p.exercise_id)).filter(Boolean).join(', ')}</span>
          <div role="group" aria-label={`Дни шаблона «${t.title}»`} style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {WEEK.map((d) => {
              const on = t.weekdays.includes(d);
              const next = on ? t.weekdays.filter((x) => x !== d) : [...t.weekdays, d].sort();
              return (
                <button
                  key={d}
                  type="button"
                  className="chip"
                  aria-pressed={on}
                  style={{ minWidth: 38, justifyContent: 'center' }}
                  onClick={() =>
                    mutate(
                      (x) => ({ ...x, gym: { ...x.gym, templates: x.gym.templates.map((y) => (y.id === t.id ? { ...y, weekdays: next } : y)) } }),
                      () => api(`workout-templates/${t.id}`, 'PATCH', { weekdays: next }),
                    )
                  }
                >
                  {WEEKDAY_SHORT[d]}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------- начать

/** Запуск тренировки: повторить прошлую или начать по плану. Общий для шапки, списка и карточки на компьютере. */
function useStart(onStarted: (id: string) => void) {
  const { gym, start, today, reload, toast } = useGym();
  const recent = recentDistinct(gym.workouts, 3);
  const planned = plannedFor(gym.templates, today);
  const [busy, setBusy] = useState(false);
  const go = async (fn: () => Promise<string | null>) => {
    setBusy(true);
    const id = await fn();
    setBusy(false);
    if (id) onStarted(id);
  };
  const repeat = (id: string) =>
    go(async () => {
      try {
        const r = await api<{ id: string }>('workouts', 'POST', { day: today, repeat_of: id });
        await reload();
        return r.id;
      } catch (e) {
        toast((e as Error).message);
        return null;
      }
    });
  return { recent, planned, busy, go, repeat, start };
}
type StartApi = ReturnType<typeof useStart>;

/** Чаще всего тренировку повторяют — она и первая; шаблон на сегодня и пустая — рядом. */
function StartCard({ st }: { st: StartApi }) {
  const { recent, planned, busy, go, repeat, start } = st;
  if (!recent.length && !planned) return null;
  const [first, ...more] = recent;
  return (
    <section className="card hide-phone" aria-labelledby="start-title" style={{ gap: 10, marginBottom: 12 }}>
      {first && (
        <>
          <span className="group-title" id="start-title" style={{ padding: 0 }}>
            Повторить прошлую
          </span>
          <div className="display" style={{ fontSize: 'calc(22px * var(--fs))', fontWeight: 700 }}>
            {first.title}
          </div>
          <span style={{ fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>
            {dayShort(first.day)} · {plural(first.exercises.length, 'упражнение', 'упражнения', 'упражнений')}
          </span>
          <button className="btn btn-primary" type="button" disabled={busy} onClick={() => repeat(first.id)}>
            <Icon name="repeat" size={18} />
            Повторить
          </button>
        </>
      )}
      {more.map((w) => (
        <div key={w.id} className="task-row" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <b>{w.title}</b> <small style={{ color: 'var(--muted)' }}>{dayShort(w.day)}</small>
          </span>
          <button className="btn btn-ghost" type="button" disabled={busy} style={{ minHeight: 36, padding: '0 10px' }} onClick={() => repeat(w.id)}>
            Повторить
          </button>
        </div>
      ))}
      {planned && (
        <div className="task-row" style={{ borderTop: '1px solid var(--line)', paddingTop: 8 }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <b>{planned.title}</b> <small style={{ color: 'var(--muted)' }}>шаблон на сегодня</small>
          </span>
          <button className="btn btn-ghost" type="button" disabled={busy} style={{ minHeight: 36, padding: '0 10px' }} onClick={() => go(() => start(planned.id))}>
            По плану
          </button>
        </div>
      )}
    </section>
  );
}

/** Телефон, «Сегодня»: прошлая тренировка крупно, прямо на цветной шапке. */
function StartHero({ st }: { st: StartApi }) {
  const { records } = useGym();
  const first = st.recent[0];
  if (!first) return null;
  const rec = recordsIn(first, records);
  const meta = [
    WEEKDAY_SHORT[weekday(first.day)],
    plural(first.exercises.length, 'упражнение', 'упражнения', 'упражнений'),
    first.finished_at ? duration(first.started_at, first.finished_at) : null,
    rec > 0 ? plural(rec, 'рекорд', 'рекорда', 'рекордов') : null,
  ].filter(Boolean);
  return (
    <div className="gym-hero gym-m">
      <span className="gym-hero-cap" id="start-title-m">
        Повторить прошлую
      </span>
      <span className="gym-hero-title">{first.title}</span>
      <span className="gym-hero-meta">{meta.join(' · ')}</span>
      <button className="gym-hero-go" type="button" disabled={st.busy} onClick={() => st.repeat(first.id)}>
        Повторить
      </button>
    </div>
  );
}

/** Телефон, «Сегодня»: другие недавние и план, неделя, свежие рекорды. */
function TodayMobile({ st }: { st: StartApi }) {
  const { gym, names, records, today, active } = useGym();
  // Тренировка уже идёт — повторять и начинать по плану нечего.
  const more = active ? [] : st.recent.slice(1);
  const planned = active ? null : st.planned;
  const cells = weekCells(gym.workouts, today);
  const recs = latestRecords(gym.workouts, records, names, 3);
  return (
    <div className="gym-m gym-today">
      {(more.length > 0 || planned) && (
        <div className="gym-card gym-rows">
          {more.map((w) => (
            <div key={w.id} className="gym-row">
              <span>
                <b>{w.title}</b>
                <small>
                  {WEEKDAY_SHORT[weekday(w.day)]} · {plural(w.exercises.length, 'упражнение', 'упражнения', 'упражнений')}
                </small>
              </span>
              <button type="button" disabled={st.busy} onClick={() => st.repeat(w.id)}>
                Повторить
              </button>
            </div>
          ))}
          {planned && (
            <div className="gym-row">
              <span>
                <b>{planned.title}</b>
                <small>шаблон на сегодня</small>
              </span>
              <button type="button" disabled={st.busy} onClick={() => st.go(() => st.start(planned.id))}>
                По плану
              </button>
            </div>
          )}
        </div>
      )}
      <div className="gym-card">
        <div className="gym-card-head">
          <span>Неделя</span>
        </div>
        <div className="gym-week" role="img" aria-label={`Неделя: тренировок ${weekDone(cells)}`}>
          {cells.map((c) => (
            <span key={c.day} className={`gym-day${c.done ? ' done' : ''}${c.today ? ' today' : ''}`}>
              {c.wd}
            </span>
          ))}
        </div>
      </div>
      {recs.length > 0 && (
        <div className="gym-card">
          <div className="gym-card-head">
            <span>Последние рекорды</span>
          </div>
          {recs.map((r) => (
            <div key={r.exercise_id} className="gym-rec">
              <span>{r.name}</span>
              <b className="mono">{r.set.weight === null ? `× ${r.set.reps}` : `${fmtW(r.set.weight)} × ${r.set.reps}`}</b>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- экран

/** Тренировки: журнал слева, открытая тренировка, справа — прогресс и шаблоны. На телефоне — вкладки из нижнего меню. */
export default function Workouts() {
  const { gym, start, active, today } = useGym();
  const params = useSearchParams();
  const router = useRouter();
  const [sel, setSel] = useState<string | null>(null);

  // Открытая тренировка — по адресу: вкладка меню без ?open= закрывает её.
  useEffect(() => {
    setSel(params.get('open'));
  }, [params]);

  const select = (id: string | null) => {
    setSel(id);
    // Вкладку («История», «Прогресс») не теряем: «Назад» вернёт туда же.
    const t = params.get('tab');
    const q = new URLSearchParams();
    if (t) q.set('tab', t);
    if (id) q.set('open', id);
    const qs = q.toString();
    router.replace(qs ? `/workouts?${qs}` : '/workouts', { scroll: false });
  };
  const open = gym.workouts.find((w) => w.id === sel) ?? null;
  const phone = useIsPhone();
  const tab = ((t) => (t === 'history' || t === 'progress' ? t : 'today'))(params.get('tab'));
  const st = useStart(select);
  const heat = useMemo(() => gymHeat(gym.workouts), [gym.workouts]);
  const streak = streakDays(gym.workouts, today);
  // Открытая тренировка на телефоне рисует свою шапку («В зале»).
  const liveOpen = phone && !!open;

  return (
    <>
      {!liveOpen && (
        <div className="page-head gym-head">
          <h1 className="h1 display" style={{ flex: 1 }}>
            Тренировки
          </h1>
          {streak > 0 && <span className="head-pill only-mobile">серия {streak} дн</span>}
          <SectionTabs items={GYM_TABS} label="Тренировки" />
          {active ? (
            <button className="btn btn-primary" type="button" onClick={() => select(active.id)}>
              Идёт: {active.title}
            </button>
          ) : (
            <>
              {gym.workouts.length > 0 && (
                <button className="btn hide-phone btn-ghost" type="button" onClick={async () => {
                  const id = await start();
                  if (id) select(id);
                }}>
                  <Icon name="plus" size={18} />
                  Пустая тренировка
                </button>
              )}
            </>
          )}
          {phone && tab === 'today' && !active && <StartHero st={st} />}
        </div>
      )}
      {/* На телефоне новая тренировка — круглой «+», как и всё «создать». */}
      {phone && !open && !active && gym.workouts.length > 0 && (
        <Fab
          label="Новая тренировка"
          onClick={async () => {
            const id = await start();
            if (id) select(id);
          }}
        />
      )}
      <div className="gym-layout" data-detail={open ? 'true' : 'false'} data-tab={tab}>
        <aside className="gym-log">
          {!active && <StartCard st={st} />}
          {phone && <TodayMobile st={st} />}
          <h2 className="group-title hide-phone" style={{ padding: '0 4px 4px' }}>
            История
          </h2>
          {gym.workouts.length === 0 && (
            <Empty
              icon="dumbbell"
              title="Подходы, веса и рекорды — здесь"
              action="Начать первую тренировку"
              onAction={async () => {
                const id = await start();
                if (id) select(id);
              }}
            />
          )}
          <div className="gym-hist">
            {gym.workouts.slice(0, 40).map((w) => (
              <button key={w.id} type="button" className="note-card" aria-current={w.id === sel ? 'true' : undefined} onClick={() => select(w.id)}>
                <span style={{ display: 'flex', gap: 8 }}>
                  <span style={{ fontWeight: 600, flex: 1 }}>{w.title}</span>
                  <span className="mono" style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--muted)' }}>
                    {dayShort(w.day)}
                  </span>
                </span>
                <span style={{ fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>
                  {w.finished_at ? duration(w.started_at, w.finished_at) : 'идёт'} · {plural(w.exercises.length, 'упражнение', 'упражнения', 'упражнений')}
                </span>
              </button>
            ))}
          </div>
        </aside>
        <div className="gym-main">
          {open ? (
            <WorkoutView key={open.id} w={open} onBack={() => select(null)} onDeleted={() => select(null)} />
          ) : (
            <div className="panel" style={{ padding: 24, color: 'var(--muted)' }}>
              Выберите тренировку в журнале или начните новую.
            </div>
          )}
        </div>
        <div className="gym-side">
          <MonthHeat id="gym-heat" color="var(--sec-gym)" days={heat} steps={GYM_STEPS} today={today} fmt={(n) => plural(n, 'подход', 'подхода', 'подходов')} />
          <Progress />
          <Templates onStarted={select} />
        </div>
      </div>
    </>
  );
}
