import { describe, expect, it } from 'vitest';
import { FOCUS_STEPS, firstMonth, focusHeat, GYM_STEPS, gymHeat, heatLevel, heatSummary, heatWeeks, quartileSteps } from '../heat';

describe('активность по месяцам', () => {
  it('сетка: неделя с понедельника, чужие дни пустые, от 4 до 6 недель', () => {
    expect(heatWeeks('2027-02')).toHaveLength(4); // 1 февраля 2027 — понедельник
    const w = heatWeeks('2026-08'); // 1 августа — суббота
    expect(w).toHaveLength(6);
    expect(w[0]).toEqual([null, null, null, null, null, '2026-08-01', '2026-08-02']);
    expect(w.flat().filter(Boolean)).toHaveLength(31);
  });
  it('уровни: нет дня — 0, день без подходов — 1, дальше по порогам', () => {
    expect([undefined, 0, 7, 8, 15, 22, 99].map((v) => heatLevel(v, GYM_STEPS))).toEqual([0, 1, 1, 2, 3, 4, 4]);
    expect([60, 1800, 3600, 7200].map((v) => heatLevel(v, FOCUS_STEPS))).toEqual([1, 2, 3, 4]);
  });
  it('тренировки: подходы за день складываются', () => {
    const w = (day: string, n: number) => ({ day, exercises: [{ sets: Array(n).fill(0) }] });
    const m = gymHeat([w('2026-12-01', 5), w('2026-12-01', 6), w('2026-11-30', 0)]);
    expect([...m]).toEqual([['2026-12-01', 11], ['2026-11-30', 0]]);
    expect(heatSummary(m, '2026-12', '2026-12-23')).toEqual({ total: 11, active: 1, best: 11 });
    // День «из будущего» (сбились часы) в сетке пустой — и в итоги не идёт.
    expect(heatSummary(m, '2026-12', '2026-11-30')).toEqual({ total: 0, active: 0, best: 0 });
  });
  it('фокус: идущая сессия прибавляется, меньше минуты — не день', () => {
    const m = focusHeat([{ day: '2026-12-01', sec: 40 }, { day: '2026-12-02', sec: 600 }], { day: '2026-12-02', sec: 60 });
    expect([...m]).toEqual([['2026-12-02', 660]]);
  });
  it('траты: пороги — по четвертям своих дней', () => {
    const m = new Map([100, 200, 300, 400, 500, 600, 700, 9000].map((v, i) => [`2026-12-0${i + 1}`, v]));
    const s = quartileSteps(m);
    expect([...m.values()].map((v) => heatLevel(v, s))).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
    expect(quartileSteps(new Map())).toEqual([0, 0, 0]);
  });
  it('листать назад — до первого месяца с данными, в том числе через год', () => {
    expect(firstMonth(new Map([['2025-12-31', 1], ['2026-01-02', 1]]), '2026-01-05')).toBe('2025-12');
    expect(firstMonth(new Map([['2026-02-01', 1]]), '2026-01-05')).toBe('2026-01');
  });
});
