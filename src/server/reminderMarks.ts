import type Database from 'better-sqlite3';
import { loginOf, notifyFamily } from './familyEvents';

/**
 * Отметки по одному появлению напоминания (день + время): «сделано» и
 * «отложено до». Общие для API (src/server/api/reminders.ts) и кнопок в
 * Telegram (src/server/telegram.ts) — чтобы семья и повторы вели себя одинаково.
 */

type DB = Database.Database;

export function markDone(
  d: DB,
  userId: string,
  cur: { id: string; title: string; household_id: string | null },
  day: string,
  slot: string,
  done: boolean,
): void {
  d.transaction(() => {
    if (done) {
      const fresh = d.prepare('insert or ignore into reminder_done (reminder_id, user_id, day, slot) values (?, ?, ?, ?)').run(cur.id, userId, day, slot).changes;
      d.prepare('delete from reminder_snooze where reminder_id = ? and day = ? and slot = ?').run(cur.id, day, slot);
      if (fresh && cur.household_id) notifyFamily(d, userId, 'done', `${cur.title} (${loginOf(d, userId)})`, '/task/tasks', cur.household_id);
    } else {
      d.prepare('delete from reminder_done where reminder_id = ? and day = ? and slot = ?').run(cur.id, day, slot);
    }
  })();
}

/** Отложить до at ('ЧЧ:ММ' местного времени); null — снять «отложено». */
export function snooze(d: DB, userId: string, reminderId: string, day: string, slot: string, at: string | null): void {
  if (at === null) {
    d.prepare('delete from reminder_snooze where reminder_id = ? and day = ? and slot = ?').run(reminderId, day, slot);
    return;
  }
  d.prepare(
    `insert into reminder_snooze (reminder_id, user_id, day, slot, at) values (?, ?, ?, ?, ?)
     on conflict (reminder_id, day, slot) do update set at = excluded.at`,
  ).run(reminderId, userId, day, slot, at);
}
