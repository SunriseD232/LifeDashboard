import { addDays, weekday } from './recur';
import { bestSet, type Workout, type WorkoutSet } from './workouts';

/**
 * Чистые подсчёты для телефонного вида «Тренировок»: серия, неделя,
 * последние рекорды. Без экрана и без базы.
 */

/** Серия: дни подряд с тренировкой, считая от сегодня (сегодня ещё не было — от вчера). Так же считает главная. */
export function streakDays(workouts: Pick<Workout, 'day'>[], today: string): number {
  const days = new Set(workouts.map((w) => w.day));
  let n = 0;
  for (let d = days.has(today) ? today : addDays(today, -1); days.has(d); d = addDays(d, -1)) n++;
  return n;
}

export interface WeekCell {
  day: string;
  /** 'Пн'…'Вс'. */
  wd: string;
  done: boolean;
  today: boolean;
}

const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];

/** Неделя с понедельника: какие дни были с тренировкой, какой — сегодня. */
export function weekCells(workouts: Pick<Workout, 'day'>[], today: string): WeekCell[] {
  const days = new Set(workouts.map((w) => w.day));
  const monday = addDays(today, -((weekday(today) + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i);
    return { day, wd: WD[weekday(day)], done: days.has(day), today: day === today };
  });
}

/** Сколько дней этой недели с тренировкой. */
export const weekDone = (cells: WeekCell[]) => cells.filter((c) => c.done).length;

/** Число рекордных подходов в тренировке. */
export const recordsIn = (w: Workout, records: Set<string>) => w.exercises.reduce((n, e) => n + e.sets.filter((s) => records.has(s.id)).length, 0);

/** Свежие рекорды: по упражнению — лучший рекордный подход самой новой тренировки с рекордом. */
export function latestRecords(
  workouts: Workout[],
  records: Set<string>,
  names: Map<string, string>,
  n: number,
): { exercise_id: string; name: string; set: Pick<WorkoutSet, 'weight' | 'reps'> }[] {
  const out: { exercise_id: string; name: string; set: Pick<WorkoutSet, 'weight' | 'reps'> }[] = [];
  const seen = new Set<string>();
  const newest = [...workouts].sort((a, b) => (a.day === b.day ? a.started_at.localeCompare(b.started_at) : a.day.localeCompare(b.day))).reverse();
  for (const w of newest) {
    for (const e of w.exercises) {
      if (seen.has(e.exercise_id)) continue;
      const best = bestSet(e.sets.filter((s) => records.has(s.id)));
      const name = names.get(e.exercise_id);
      if (!best || !name) continue;
      seen.add(e.exercise_id);
      out.push({ exercise_id: e.exercise_id, name, set: best });
      if (out.length >= n) return out;
    }
  }
  return out;
}
