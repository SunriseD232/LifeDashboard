import { describe, expect, it } from 'vitest';
import { latestRecords, recordsIn, streakDays, weekCells, weekDone } from '../gymView';
import { recordSetIds, type Workout } from '../workouts';

const w = (id: string, day: string, sets: [string, string, number | null, number][]): Workout => {
  const by = new Map<string, Workout['exercises'][number]>();
  for (const [sid, ex, weight, reps] of sets) {
    if (!by.has(ex)) by.set(ex, { id: `${id}-${ex}`, exercise_id: ex, sets: [] });
    by.get(ex)!.sets.push({ id: sid, weight, reps });
  }
  return { id, title: id, day, started_at: `${day} 16:00:00`, finished_at: `${day} 16:52:00`, note: null, template_id: null, exercises: [...by.values()] };
};

const hist = [
  w('a', '2026-12-14', [['a1', 'bench', 60, 8], ['a2', 'bench', 65, 8]]),
  w('b', '2026-12-15', [['b1', 'bench', 70, 8], ['b2', 'pull', 50, 8], ['b3', 'pull', 55, 8]]),
];

describe('вид тренировок', () => {
  it('серия: от сегодня или от вчера', () => {
    expect(streakDays(hist, '2026-12-16')).toBe(2);
    expect(streakDays(hist, '2026-12-17')).toBe(0);
    expect(streakDays([...hist, w('c', '2026-12-16', [])], '2026-12-16')).toBe(3);
  });
  it('неделя с понедельника', () => {
    const c = weekCells(hist, '2026-12-16');
    expect(c.map((x) => x.wd)).toEqual(['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']);
    expect(c[0].day).toBe('2026-12-14');
    expect(c.filter((x) => x.today).map((x) => x.wd)).toEqual(['Ср']);
    expect(weekDone(c)).toBe(2);
  });
  it('рекорды: последние по упражнению', () => {
    const rec = recordSetIds(hist);
    expect(recordsIn(hist[1], rec)).toBe(2);
    const r = latestRecords(hist, rec, new Map([['bench', 'Жим'], ['pull', 'Тяга']]), 3);
    expect(r.map((x) => `${x.name} ${x.set.weight}×${x.set.reps}`)).toEqual(['Жим 70×8', 'Тяга 55×8']);
  });
});
