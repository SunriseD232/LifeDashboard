import { describe, expect, it } from 'vitest';
import { BANDLESS, PALETTES, sectionOf } from '../theme';

describe('sectionOf', () => {
  it('у каждого раздела свой цвет, вложенные адреса — того же раздела', () => {
    expect(sectionOf('/tasks')).toBe('tasks');
    expect(sectionOf('/money/ops')).toBe('money');
    expect(sectionOf('/kitchen/new')).toBe('kitchen');
    expect(sectionOf('/workouts')).toBe('gym');
    expect(sectionOf('/lists')).toBe('lists');
    expect(sectionOf('/notes')).toBe('notes');
    expect(sectionOf('/vacations')).toBe('vacations');
    expect(sectionOf('/week')).toBe('week');
    expect(sectionOf('/settings/home')).toBe('more');
    expect(sectionOf('/guide')).toBe('more');
  });
  it('главная и похожие адреса — без раздела', () => {
    expect(sectionOf('/')).toBeNull();
    expect(sectionOf('/tasksx')).toBeNull();
    expect(sectionOf('/moneybox')).toBeNull();
  });
  it('без цветной полосы — только «Дела» (там часы)', () => {
    expect(BANDLESS).toEqual(['tasks']);
  });
  it('три гаммы, по пять образцов', () => {
    expect(PALETTES.map((p) => p.id)).toEqual(['bright', 'soft', 'grey']);
    for (const p of PALETTES) expect(p.colors).toHaveLength(5);
  });
});
