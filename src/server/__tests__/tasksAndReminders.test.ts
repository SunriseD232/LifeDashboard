import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate, MIGRATIONS } from '@/lib/migrations';
import { reminders } from '../api/reminders';
import { tasks } from '../api/tasks';
import type { Ctx } from '../http';
import { doneKeys, readReminders } from '../reminderStore';
import { readTasks } from '../taskStore';
import { upcomingAlarms } from '../alarms';

/** Дела (план дня, «Когда-нибудь») и напоминания (выключатель), перевод одного в другое. */

function setup() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  migrate(d);
  const user = d.prepare("insert into users (id, login, password_hash) values (?, ?, 'x')");
  ['me', 'wife'].forEach((u) => user.run(u, u));
  d.prepare("insert into households (id, name, created_by) values ('h', 'Семья', 'me')").run();
  d.prepare("insert into household_members (user_id, household_id) values ('me', 'h'), ('wife', 'h')").run();
  return d;
}

const ctx = (d: Database.Database, method: string, body: Record<string, unknown>, id?: string, action?: string, userId = 'me') =>
  ({ d, userId, method, body, id, action }) as unknown as Ctx;
const DAY = '2026-12-18';
const once = { kind: 'once', date: DAY };

describe('миграция 27', () => {
  it('открытые дела до неё — в «Когда-нибудь», закрытые — нет; напоминания включены', () => {
    const d = new Database(':memory:');
    d.pragma('foreign_keys = ON');
    for (const m of MIGRATIONS.filter((x) => x.version < 27)) {
      m.up(d);
      d.pragma(`user_version = ${m.version}`);
    }
    d.prepare("insert into users (id, login, password_hash) values ('me', 'me', 'x')").run();
    d.prepare("insert into tasks (id, user_id, title) values ('open', 'me', 'Открытое')").run();
    d.prepare("insert into tasks (id, user_id, title, done_at) values ('closed', 'me', 'Закрытое', ?)").run(DAY);
    d.prepare("insert into reminders (id, user_id, title, times, rule) values ('r', 'me', 'Врач', '[\"09:00\"]', ?)").run(JSON.stringify(once));
    migrate(d);
    const by = Object.fromEntries((d.prepare('select id, someday from tasks').all() as { id: string; someday: number }[]).map((r) => [r.id, r.someday]));
    expect(by).toEqual({ open: 1, closed: 0 });
    expect(readReminders(d, 'me')[0].enabled).toBe(true);
  });
});

describe('план дня и «Когда-нибудь»', () => {
  it('новое дело — во «Входящих»; можно сразу в план или в «Когда-нибудь»', () => {
    const d = setup();
    tasks(ctx(d, 'POST', { title: 'Входящее' }));
    tasks(ctx(d, 'POST', { title: 'В план', plan: DAY }));
    tasks(ctx(d, 'POST', { title: 'Потом', someday: true }));
    const t = readTasks(d, 'me', DAY).tasks.map((x) => [x.title, x.plan, x.someday]);
    expect(t).toEqual([
      ['Входящее', null, false],
      ['В план', DAY, false],
      ['Потом', null, true],
    ]);
  });
  it('план у каждого свой: общее дело в плане у меня — не в плане у жены', () => {
    const d = setup();
    const { id } = tasks(ctx(d, 'POST', { title: 'Купить ёлку', shared: true })) as { id: string };
    tasks(ctx(d, 'PATCH', { plan: DAY }, id));
    expect(readTasks(d, 'me', DAY).tasks[0].plan).toBe(DAY);
    expect(readTasks(d, 'wife', DAY).tasks[0].plan).toBeNull();
    tasks(ctx(d, 'PATCH', { plan: DAY }, id, undefined, 'wife'));
    tasks(ctx(d, 'PATCH', { plan: null }, id));
    expect(readTasks(d, 'me', DAY).tasks[0].plan).toBeNull();
    expect(readTasks(d, 'wife', DAY).tasks[0].plan).toBe(DAY);
  });
  it('в «Когда-нибудь» — из плана уходит; в план — «Когда-нибудь» помнится до завтра', () => {
    const d = setup();
    const { id } = tasks(ctx(d, 'POST', { title: 'Дело', plan: DAY })) as { id: string };
    tasks(ctx(d, 'PATCH', { someday: true }, id));
    expect(readTasks(d, 'me', DAY).tasks[0]).toMatchObject({ plan: null, someday: true });
    tasks(ctx(d, 'PATCH', { plan: DAY }, id));
    // В плане сегодня (план главнее), не сделали — завтра снова в «Когда-нибудь».
    expect(readTasks(d, 'me', DAY).tasks[0]).toMatchObject({ plan: DAY, someday: true });
    expect(() => tasks(ctx(d, 'PATCH', { plan: 'завтра' }, id))).toThrow();
  });
});

describe('дело ↔ напоминание', () => {
  it('дело → напоминание: тот же id, поля и история отметок', () => {
    const d = setup();
    const { id } = tasks(ctx(d, 'POST', { title: 'Полить цветы', tags: ['дом'], priority: 2, note: 'на кухне' })) as { id: string };
    tasks(ctx(d, 'POST', { day: '2026-12-10' }, id, 'done'));
    tasks(ctx(d, 'POST', { day: '2026-12-10' }, id, 'undo'));
    d.prepare("insert into task_log (task_id, user_id, day) values (?, 'me', '2026-12-01')").run(id);
    const res = tasks(ctx(d, 'POST', { times: ['10:00'], rule: { kind: 'once', date: '2026-12-19' }, alert: 'once' }, id, 'to-reminder')) as { id: string };
    expect(res.id).toBe(id);
    expect(readTasks(d, 'me', DAY).tasks).toEqual([]);
    const r = readReminders(d, 'me')[0];
    expect(r).toMatchObject({ id, title: 'Полить цветы', tags: ['дом'], priority: 2, note: 'на кухне', alert: 'once', times: ['10:00'], last_done: '2026-12-01' });
  });
  it('напоминание → дело: тот же id, дни отметок — в истории дела, само дело открыто', () => {
    const d = setup();
    const { id } = reminders(ctx(d, 'POST', { title: 'Таблетки', times: ['08:00', '20:00'], rule: { kind: 'repeat', unit: 'day', every: 1, start: '2026-12-01' } })) as { id: string };
    reminders(ctx(d, 'PUT', { day: '2026-12-15', slot: '08:00', done: true }, id, 'done'));
    reminders(ctx(d, 'PUT', { day: '2026-12-15', slot: '20:00', done: true }, id, 'done'));
    reminders(ctx(d, 'PUT', { day: '2026-12-16', slot: '08:00', done: true }, id, 'done'));
    reminders(ctx(d, 'POST', {}, id, 'to-task'));
    expect(readReminders(d, 'me', { all: true })).toEqual([]);
    const t = readTasks(d, 'me', DAY).tasks[0];
    expect(t).toMatchObject({ id, title: 'Таблетки', done_at: null, someday: false, plan: null });
    expect(d.prepare('select day, slot from task_log where task_id = ? order by day, slot').all(id)).toEqual([
      { day: '2026-12-15', slot: '08:00' },
      { day: '2026-12-15', slot: '20:00' },
      { day: '2026-12-16', slot: '08:00' },
    ]);
  });
  it('чужое общее перевести нельзя — и ничего не теряется', () => {
    const d = setup();
    const { id } = tasks(ctx(d, 'POST', { title: 'Общее', shared: true })) as { id: string };
    expect(() => tasks(ctx(d, 'POST', { times: ['10:00'], rule: once }, id, 'to-reminder', 'wife'))).toThrow();
    expect(readTasks(d, 'me', DAY).tasks.map((x) => x.id)).toEqual([id]);
    expect(readReminders(d, 'me')).toEqual([]);
  });
  it('перевод туда и обратно — история на месте', () => {
    const d = setup();
    const { id } = tasks(ctx(d, 'POST', { title: 'Туда-обратно' })) as { id: string };
    d.prepare("insert into task_log (task_id, user_id, day) values (?, 'me', '2026-12-02')").run(id);
    tasks(ctx(d, 'POST', { times: ['09:00'], rule: once }, id, 'to-reminder'));
    reminders(ctx(d, 'POST', {}, id, 'to-task'));
    expect((d.prepare('select day from task_log where task_id = ?').all(id) as { day: string }[]).map((x) => x.day)).toEqual(['2026-12-02']);
  });
});

describe('перевод: кто и во сколько отметил', () => {
  it('туда и обратно — каждое время и каждый человек на месте', () => {
    const d = setup();
    const { id } = reminders(ctx(d, 'POST', { title: 'Таблетки', shared: true, times: ['08:00', '20:00'], rule: { kind: 'repeat', unit: 'day', every: 1, start: '2026-12-01' } })) as { id: string };
    reminders(ctx(d, 'PUT', { day: '2026-12-17', slot: '08:00', done: true }, id, 'done'));
    reminders(ctx(d, 'PUT', { day: '2026-12-17', slot: '20:00', done: true }, id, 'done', 'wife'));
    reminders(ctx(d, 'PUT', { day: DAY, slot: '20:00', done: true }, id, 'done', 'wife'));
    reminders(ctx(d, 'POST', {}, id, 'to-task'));
    // Открытое дело с сегодняшней отметкой — не «сделано сегодня».
    expect(readTasks(d, 'me', DAY).doneToday).toEqual([]);
    tasks(ctx(d, 'POST', { times: ['08:00', '20:00'], rule: { kind: 'repeat', unit: 'day', every: 1, start: '2026-12-01' } }, id, 'to-reminder'));
    const marks = d.prepare('select user_id, day, slot from reminder_done where reminder_id = ? order by day, slot').all(id);
    expect(marks).toEqual([
      { user_id: 'me', day: '2026-12-17', slot: '08:00' },
      { user_id: 'wife', day: '2026-12-17', slot: '20:00' },
      { user_id: 'wife', day: DAY, slot: '20:00' },
    ]);
  });
});

describe('выключенное напоминание', () => {
  it('общее выключить может только автор', () => {
    const d = setup();
    const { id } = reminders(ctx(d, 'POST', { title: 'Общее', shared: true, times: ['09:00'], rule: once })) as { id: string };
    expect(() => reminders(ctx(d, 'PATCH', { enabled: false }, id, undefined, 'wife'))).toThrow();
    expect(readReminders(d, 'me')).toHaveLength(1);
  });
  it('не видно рассылке и будильникам, но видно экрану с { all }', () => {
    const d = setup();
    const { id } = reminders(ctx(d, 'POST', { title: 'Будильник', times: ['07:00'], rule: once, alert: 'alarm' })) as { id: string };
    reminders(ctx(d, 'PATCH', { enabled: false }, id));
    expect(readReminders(d, 'me')).toEqual([]);
    expect(readReminders(d, 'me', { all: true })[0]).toMatchObject({ id, enabled: false });
    expect(upcomingAlarms(d, 'me', new Date(`${DAY}T03:00:00Z`), false)).toEqual([]);
    reminders(ctx(d, 'PATCH', { enabled: true }, id));
    expect(readReminders(d, 'me')[0].enabled).toBe(true);
    expect(doneKeys(d, 'me', DAY)).toEqual([]);
  });
});
