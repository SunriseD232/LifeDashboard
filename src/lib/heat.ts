import { monthGrid } from './agenda';

/**
 * Месяц квадратиками (как на GitHub) — для «Тренировок» и «Фокуса»: чем
 * больше сделано за день, тем гуще цвет. Без экрана и без базы.
 */

/** День → сколько сделано. День есть в наборе — значит, что-то было (даже 0). */
export type HeatDays = ReadonlyMap<string, number>;

/** Пороги уровней 2, 3 и 4 — постоянные, чтобы месяцы можно было сравнивать. */
export type HeatSteps = readonly [number, number, number];

/** Подходы за день. */
export const GYM_STEPS: HeatSteps = [8, 15, 22];
/** Чистые секунды за день: полчаса, час, два часа. */
export const FOCUS_STEPS: HeatSteps = [30 * 60, 3600, 2 * 3600];

/**
 * Пороги для трат: «много» у каждого своё, поэтому — по четвертям всех его
 * дней с тратами (как на GitHub). Месяцы между собой по-прежнему сравнимы.
 */
export function quartileSteps(days: HeatDays): HeatSteps {
  const v = [...days.values()].sort((a, b) => a - b);
  const at = (q: number) => v[Math.min(v.length - 1, Math.floor(v.length * q))] ?? 0;
  return [at(0.25), at(0.5), at(0.75)];
}

export const monthOf = (day: string) => day.slice(0, 7);

/** 0 — ничего не было, 1…4 — от «немного» до «много». */
export function heatLevel(v: number | undefined, steps: HeatSteps): 0 | 1 | 2 | 3 | 4 {
  if (v === undefined) return 0;
  return v >= steps[2] ? 4 : v >= steps[1] ? 3 : v >= steps[0] ? 2 : 1;
}

/** Недели месяца 'ГГГГ-ММ' с понедельника; чужие дни — null. */
export function heatWeeks(month: string): (string | null)[][] {
  return monthGrid(month).map((w) => w.map((d) => (monthOf(d) === month ? d : null)));
}

/** Самый ранний месяц с данными (не позже текущего) — дальше листать незачем. */
export function firstMonth(days: HeatDays, today: string): string {
  let min = today;
  for (const d of days.keys()) if (d < min) min = d;
  return monthOf(min);
}

/** Итоги месяца по сегодняшний день: будущие дни в сетке пустые — и в счёт не идут. */
export function heatSummary(days: HeatDays, month: string, today: string): { total: number; active: number; best: number } {
  let total = 0;
  let active = 0;
  let best = 0;
  for (const [d, v] of days) {
    if (monthOf(d) !== month || d > today) continue;
    total += v;
    active++;
    best = Math.max(best, v);
  }
  return { total, active, best };
}

/** Тренировки: подходы по дням. Тренировка без подходов — тоже день с тренировкой, как в «Неделе». */
export function gymHeat(workouts: { day: string; exercises: { sets: unknown[] }[] }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of workouts) m.set(w.day, (m.get(w.day) ?? 0) + w.exercises.reduce((n, e) => n + e.sets.length, 0));
  return m;
}

/** Фокус: чистые секунды по дням вместе с идущей сессией; меньше минуты — не считается, как в серии. */
export function focusHeat(days: { day: string; sec: number }[], running: { day: string; sec: number } | null): Map<string, number> {
  const m = new Map<string, number>();
  for (const d of running ? [...days, running] : days) m.set(d.day, (m.get(d.day) ?? 0) + d.sec);
  for (const [d, v] of m) if (v < 60) m.delete(d);
  return m;
}
