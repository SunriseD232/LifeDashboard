import { describe, expect, it } from 'vitest';
import { beatTarget, duration, exerciseChoices, findExercises, lastTime, parseSet, personalBest, plannedFor, recentDistinct, recordSetIds, setLabel, tonnage, weeklyBest, type Workout } from '../workouts';

const w = (id: string, day: string, sets: [string, string, number | null, number][]): Workout => {
  const by = new Map<string, Workout['exercises'][number]>();
  for (const [sid, ex, weight, reps] of sets) {
    if (!by.has(ex)) by.set(ex, { id: `${id}-${ex}`, exercise_id: ex, sets: [] });
    by.get(ex)!.sets.push({ id: sid, weight, reps });
  }
  return { id, title: id, day, started_at: `${day} 16:00:00`, finished_at: `${day} 16:52:00`, note: null, template_id: null, exercises: [...by.values()] };
};

const history = [
  w('a', '2026-09-23', [['a1', 'bench', 60, 10], ['a2', 'bench', 65, 8], ['a3', 'pull', null, 8]]),
  w('b', '2026-09-30', [['b1', 'bench', 65, 8], ['b2', 'bench', 67.5, 6], ['b3', 'pull', null, 10]]),
  w('c', '2026-10-01', [['c1', 'bench', 70, 8], ['c2', 'bench', 72.5, 6]]),
];

describe('подход из полей', () => {
  it('запятая, свой вес, округление и границы', () => {
    expect(parseSet('82,5', '8')).toEqual({ weight: 82.5, reps: 8 });
    expect(parseSet('82.555', '8')).toEqual({ weight: 82.56, reps: 8 });
    expect(parseSet('', '10')).toEqual({ weight: null, reps: 10 });
    expect(parseSet('0', '10')).toEqual({ weight: null, reps: 10 });
    expect(parseSet('1000', '1000')).toEqual({ weight: 1000, reps: 1000 });
    for (const [kg, n] of [['1001', '8'], ['8,2,5', '8'], [',', '8'], ['80', ''], ['80', '0'], ['80', '1001']]) expect(parseSet(kg, n)).toBeNull();
  });

  it('после правки рекорд переходит к другому подходу', () => {
    const wrong = [w('a', '2026-10-01', [['a1', 'bench', 80, 8]]), w('b', '2026-10-03', [['b1', 'bench', 825, 8], ['b2', 'bench', 85, 6]])];
    expect([...recordSetIds(wrong)]).toEqual(['b1']);
    wrong[1].exercises[0].sets[0].weight = 80;
    expect([...recordSetIds(wrong)]).toEqual(['b2']);
  });
});

describe('тренировки', () => {
  it('тоннаж без своего веса', () => {
    expect(tonnage(history[0])).toBe(600 + 520);
  });
  it('рекорды — лучше всего прежнего, первый подход не рекорд', () => {
    expect([...recordSetIds(history)].sort()).toEqual(['a2', 'b2', 'b3', 'c1', 'c2']);
  });
  it('прошлый раз — до этой тренировки', () => {
    const last = lastTime(history, 'bench', history[2]);
    expect(last?.day).toBe('2026-09-30');
    expect(last?.best).toEqual({ id: 'b2', weight: 67.5, reps: 6 });
    expect(lastTime(history, 'bench', history[0])).toBeNull();
  });
  it('лучший вес по неделям', () => {
    const wk = weeklyBest(history, 'bench', '2026-10-02', 3);
    expect(wk).toEqual([
      { week: '2026-09-14', weight: null },
      { week: '2026-09-21', weight: 65 },
      { week: '2026-09-28', weight: 72.5 },
    ]);
  });
  it('рекорд за всё время и подписи', () => {
    expect(personalBest(history, 'bench')).toEqual({ id: 'c2', weight: 72.5, reps: 6 });
    expect(setLabel({ weight: 72.5, reps: 6 })).toBe('72,5 кг × 6');
    expect(setLabel({ weight: null, reps: 10 })).toBe('свой вес × 10');
  });
  it('длительность', () => {
    expect(duration('2026-10-01 16:00:00', '2026-10-01 16:52:00')).toBe('52 мин');
    expect(duration('2026-10-01 16:00:00', '2026-10-01 17:05:00')).toBe('1 ч 05 мин');
  });
  it('план на день недели', () => {
    const t = [{ id: 'legs', title: 'Ноги', weekdays: [1, 4], plan: [] }];
    expect(plannedFor(t, '2026-10-05')?.id).toBe('legs');
    expect(plannedFor(t, '2026-10-06')).toBeNull();
  });
});

describe('побей прошлый раз и повторить прошлую', () => {
  it('цель: +1 повтор; с 12 повторов — +2,5 кг и меньше повторов; свой вес — повторы', () => {
    expect(beatTarget({ weight: 80, reps: 6 })).toEqual({ weight: 80, reps: 7 });
    expect(beatTarget({ weight: 80, reps: 12 })).toEqual({ weight: 82.5, reps: 8 });
    expect(beatTarget({ weight: 20, reps: 15 })).toEqual({ weight: 22.5, reps: 11 });
    expect(beatTarget({ weight: null, reps: 15 })).toEqual({ weight: null, reps: 16 });
  });
  it('последние тренировки с разными названиями, свежие первыми, пустые — нет', () => {
    const list = [
      { ...history[0], title: 'Грудь' },
      { ...history[1], title: 'Ноги' },
      { ...history[2], title: 'грудь ' },
      { ...w('d', '2026-10-02', []), title: 'Пустая' },
    ];
    expect(recentDistinct(list, 3).map((x) => x.id)).toEqual(['c', 'b']);
  });
});

describe('выбор упражнения', () => {
  const mine = [
    { id: 'old', name: 'Ягодичный мост' },
    { id: 'pull', name: 'Подтягивания' },
    { id: 'bench', name: 'Жим  штанги лежа' },
  ];
  const list = exerciseChoices(mine, history, { id: 'now', exercises: [{ id: 'x', exercise_id: 'pull', sets: [] }] });
  it('свои — недавние первыми, частые без повторов', () => {
    expect(list.slice(0, 3).map((c) => c.id)).toEqual(['bench', 'pull', 'old']);
    expect(list[0].last).toMatchObject({ weight: 72.5, reps: 6 });
    expect(list[1].here).toBe(true);
    expect(list.filter((c) => c.name === 'Подтягивания' || c.name === 'Жим штанги лёжа')).toHaveLength(1);
  });
  it('слова в любом порядке, «ё» = «е»', () => {
    const names = (q: string) => findExercises(list, q).map((c) => c.name);
    expect(names('лёжа жим')).toEqual(['Жим  штанги лежа', 'Жим гантелей лёжа']);
    expect(names('подъем')).toContain('Подъём штанги на бицепс');
    expect(names('  ')).toHaveLength(list.length);
    expect(names('зззз')).toEqual([]);
  });
});
