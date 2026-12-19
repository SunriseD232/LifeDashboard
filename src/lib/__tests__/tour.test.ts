import { describe, expect, it } from 'vitest';
import { markSeen, seenVersion, TOUR, tourSteps, tourVersion } from '../tour';

const tasks = TOUR.tasks;

describe('подсказки по версиям', () => {
  it('не видел раздел — весь раздел; видел первую версию — только новое', () => {
    const all = tourSteps(tasks, ['setup'], true);
    expect(all.fresh).toBe(false);
    expect(all.steps.length).toBe(tasks.steps.length);

    const news = tourSteps(tasks, ['setup', 'tasks'], true);
    expect(news.fresh).toBe(true);
    expect(news.steps.length).toBeGreaterThan(0);
    expect(news.steps.every((s) => (s.since ?? 1) > 1)).toBe(true);
  });

  it('видел всё или выключил подсказки — ничего', () => {
    const seen = markSeen(['setup', 'tasks'], tasks);
    expect(seen).toEqual(['setup', `tasks@${tourVersion(tasks)}`]);
    expect(tourSteps(tasks, seen, true).steps).toEqual([]);
    expect(tourSteps(tasks, ['tasks', '*'], true).steps).toEqual([]);
    expect(tourSteps(TOUR.focus, ['*'], true).steps).toEqual([]);
  });

  it('раздел без новых шагов отмечается старым именем; чужие отметки не путаются', () => {
    expect(markSeen([], TOUR.notes)).toEqual(['notes']);
    expect(seenVersion(['tasks2', 'tasks@x', 'notes@3'], 'tasks')).toBe(0);
    expect(seenVersion(['tasks', 'tasks@2'], 'tasks')).toBe(2);
  });

  it('шаги с ИИ — только с ИИ', () => {
    const ai = TOUR.notes.steps.filter((s) => s.ai).length;
    expect(tourSteps(TOUR.notes, [], false).steps.length).toBe(TOUR.notes.steps.length - ai);
  });
});
