import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BANDLESS, PALETTES, SWATCHES, sectionOf } from '../theme';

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
  it('три гаммы; у каждой в CSS есть все цвета разделов', () => {
    expect(PALETTES.map((p) => p.id)).toEqual(['bright', 'soft', 'grey']);
    const css = readFileSync(path.join(__dirname, '../../app/globals.css'), 'utf8');
    for (const p of PALETTES) {
      const m = css.match(new RegExp(`\\[data-palette='${p.id}'\\] \\{([^}]*)\\}`));
      expect(m, p.id).toBeTruthy();
      for (const sec of [...SWATCHES, 'more']) expect(m![1], `${p.id} ${sec}`).toMatch(new RegExp(`--sec-${sec}: #[0-9a-f]{6};`));
    }
  });
});
