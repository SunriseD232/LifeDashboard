import type Database from 'better-sqlite3';
import type { Rule } from '@/lib/recur';
import type { Alert } from '@/lib/types';
import { HttpError } from './http';

/**
 * Дело ↔ напоминание — с тем же id и с историей отметок. Раньше окно
 * создавало новую запись и удаляло старую, а каскад стирал все отметки. Здесь
 * всё в одной транзакции: копия строки, копия отметок, потом удаление старой.
 * Тот же id — ссылки с Главной, кнопки в Telegram, push ?focus= и поиск не
 * ломаются (и одна общая «связка» id пригодится, если дела и напоминания
 * станут одной таблицей).
 */

interface TaskRow {
  id: string;
  user_id: string;
  household_id: string | null;
  title: string;
  note: string | null;
  tags: string;
  priority: number;
  checklist_id: string | null;
  assignee_id: string | null;
}

interface ReminderRow extends TaskRow {
  times: string;
}

export function taskToReminder(
  d: Database.Database,
  userId: string,
  id: string,
  to: { times: string[]; rule: Rule; alert: Alert; nag: number | null },
): void {
  const t = d.prepare('select id, user_id, household_id, title, note, tags, priority, checklist_id, assignee_id from tasks where id = ?').get(id) as TaskRow | undefined;
  if (!t) throw new HttpError(404, 'Дело не найдено.');
  if (t.household_id && t.user_id !== userId) throw new HttpError(403, 'Сделать напоминанием общее дело может только автор.');
  if (d.prepare('select 1 from reminders where id = ?').get(id)) throw new HttpError(409, 'Напоминание с таким id уже есть.');
  d.transaction(() => {
    d.prepare(
      'insert into reminders (id, user_id, title, times, rule, checklist_id, nag, alert, tags, priority, note, household_id, assignee_id) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(t.id, t.user_id, t.title.slice(0, 120), JSON.stringify(to.times), JSON.stringify(to.rule), t.checklist_id, to.nag, to.alert, t.tags, t.priority, t.note, t.household_id, t.assignee_id);
    // Отметки дела — дни; у напоминания отметка ещё и по времени: своё, если
    // отметка пришла из напоминания, иначе — первое.
    d.prepare('insert or ignore into reminder_done (reminder_id, user_id, day, slot) select task_id, user_id, day, coalesce(slot, ?) from task_log where task_id = ?').run(to.times[0], id);
    d.prepare('delete from tasks where id = ?').run(id);
  })();
}

export function reminderToTask(d: Database.Database, userId: string, id: string): void {
  const r = d.prepare('select id, user_id, household_id, title, note, tags, priority, checklist_id, assignee_id, times from reminders where id = ?').get(id) as ReminderRow | undefined;
  if (!r) throw new HttpError(404, 'Напоминание не найдено.');
  if (r.household_id && r.user_id !== userId) throw new HttpError(403, 'Сделать делом общее напоминание может только автор.');
  if (d.prepare('select 1 from tasks where id = ?').get(id)) throw new HttpError(409, 'Дело с таким id уже есть.');
  d.transaction(() => {
    d.prepare('insert into tasks (id, user_id, household_id, title, note, tags, priority, checklist_id, assignee_id) values (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      r.id,
      r.user_id,
      r.household_id,
      r.title,
      r.note,
      r.tags,
      r.priority,
      r.checklist_id,
      r.assignee_id,
    );
    // Каждая отметка — в историю дела, с тем, кто отметил, и временем. Само
    // дело — открытое: делом становится то, что ещё предстоит.
    d.prepare('insert into task_log (task_id, user_id, day, slot) select reminder_id, user_id, day, slot from reminder_done where reminder_id = ? order by day, slot').run(id);
    d.prepare('delete from reminders where id = ?').run(id);
  })();
}
