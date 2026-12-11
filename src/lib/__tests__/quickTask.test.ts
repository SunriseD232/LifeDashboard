import { describe, expect, it } from 'vitest';
import { parseQuickTask } from '../quickTask';

// 2026-12-12 — суббота, сейчас 13:00, «по умолчанию» — 10:00.
const q = (s: string) => parseQuickTask(s, '2026-12-12', 13 * 60, '10:00');

describe('строка «Добавить» над делами', () => {
  it('без дня и времени — задача как есть', () => {
    expect(q('купить хлеб')).toEqual({ kind: 'task', title: 'купить хлеб' });
    expect(q('прочитать 3 главы')).toEqual({ kind: 'task', title: 'прочитать 3 главы' });
  });
  it('завтра / послезавтра / день недели, со временем и без', () => {
    expect(q('позвонить маме завтра в 10')).toEqual({ kind: 'rem', title: 'позвонить маме', date: '2026-12-13', time: '10:00' });
    expect(q('отчёт в пятницу')).toEqual({ kind: 'rem', title: 'отчёт', date: '2026-12-18', time: '10:00' });
    expect(q('послезавтра 18:30 кино')).toEqual({ kind: 'rem', title: 'кино', date: '2026-12-14', time: '18:30' });
    expect(q('встреча в сб')).toEqual({ kind: 'rem', title: 'встреча', date: '2026-12-19', time: '10:00' });
  });
  it('время без дня — сегодня, если не прошло, иначе завтра', () => {
    expect(q('созвон 15:00')).toEqual({ kind: 'rem', title: 'созвон', date: '2026-12-12', time: '15:00' });
    expect(q('пробежка в 7:30')).toEqual({ kind: 'rem', title: 'пробежка', date: '2026-12-13', time: '07:30' });
  });
  it('даты: 15.12, 3 января (следующий год), с годом', () => {
    expect(q('врач 15.12 9:30')).toEqual({ kind: 'rem', title: 'врач', date: '2026-12-15', time: '09:30' });
    expect(q('продлить страховку 3 января')).toEqual({ kind: 'rem', title: 'продлить страховку', date: '2027-01-03', time: '10:00' });
    expect(q('паспорт 01.02.27')).toEqual({ kind: 'rem', title: 'паспорт', date: '2027-02-01', time: '10:00' });
  });
  it('обычные фразы остаются задачами', () => {
    for (const t of ['купить 3 мандарина', 'молоко 1.5 л', 'молоко 2.5', 'в 3 подъезде', 'в 1 классе собрание', 'купить 2 молока', 'съесть 10 маленьких', 'масло 10 марок'])
      expect(q(t), t).toEqual({ kind: 'task', title: t });
  });
  it('время через точку, «в 7 вечера», несуществующие и прошлые даты', () => {
    expect(q('встреча в 10.30')).toEqual({ kind: 'rem', title: 'встреча', date: '2026-12-13', time: '10:30' });
    expect(q('курс 14.30')).toEqual({ kind: 'rem', title: 'курс', date: '2026-12-12', time: '14:30' });
    expect(q('созвон в 7 вечера')).toEqual({ kind: 'rem', title: 'созвон', date: '2026-12-12', time: '19:00' });
    expect(q('31.02 тест')).toEqual({ kind: 'task', title: '31.02 тест' });
    expect(q('29.02 тест')).toEqual({ kind: 'rem', title: 'тест', date: '2028-02-29', time: '10:00' });
    expect(q('паспорт 15.12.2025')).toEqual({ kind: 'task', title: 'паспорт 15.12.2025' });
    expect(q('7 мая концерт')).toEqual({ kind: 'rem', title: 'концерт', date: '2027-05-07', time: '10:00' });
  });
  it('«сегодня» без времени, когда время по умолчанию прошло, — ближайший час', () => {
    expect(q('полить цветы сегодня')).toEqual({ kind: 'rem', title: 'полить цветы', date: '2026-12-12', time: '14:00' });
  });
});
