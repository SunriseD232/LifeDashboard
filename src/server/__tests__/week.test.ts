import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { migrate } from '@/lib/migrations';

// userLogin() ходит в общую базу — подменяем, чтобы тест не трогал data/lifedashboard.db.
let current: Database.Database;
vi.mock('@/lib/db', () => ({ db: () => current }));
const { weekLines, weekOf, weekSummary } = await import('../weekSummary');

function setup() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  migrate(d);
  d.prepare("insert into users (id, login, password_hash) values ('me', 'me', 'x')").run();
  current = d;
  return d;
}

describe('итоги недели', () => {
  it('неделя Пн–Вс', () => {
    expect(weekOf('2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
    expect(weekOf('2026-12-07')).toEqual({ from: '2026-12-07', to: '2026-12-13' });
  });

  it('дела и тренировки за неделю; пустые разделы — null', () => {
    const d = setup();
    d.prepare("insert into reminders (id, user_id, title, times, rule) values ('r', 'me', 'Вода', '[\"09:00\"]', '{\"kind\":\"once\",\"date\":\"2026-12-08\"}')").run();
    const done = d.prepare("insert into reminder_done (reminder_id, user_id, day, slot) values ('r', 'me', ?, ?)");
    done.run('2026-12-08', '09:00');
    done.run('2026-12-09', '09:00');
    done.run('2026-12-09', '10:00');
    done.run('2026-12-01', '09:00');
    d.prepare("insert into workouts (id, user_id, title, day) values ('w1', 'me', 'Грудь', '2026-12-10'), ('w0', 'me', 'Ноги', '2026-12-02')").run();
    const s = weekSummary(d, 'me', '2026-12-13');
    expect(s.title).toBe('7 декабря — 13 декабря');
    expect(s.tasks).toEqual({ done: 0, reminders: 3, best_day: '2026-12-09' });
    expect(s.gym).toMatchObject({ count: 1, prev: 1 });
    expect(s.money).toBeNull();
    expect(s.kitchen).toBeNull();
    expect(weekLines(s)).toEqual(['Дела: сделано 3, больше всего — в среду.', 'Тренировки: 1.']);
  });
});
