import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import { addDays } from '@/lib/recur';
import { minutesOf } from '@/lib/dates';
import { FALLBACK_TZ, localParts } from '@/lib/localTime';
import { occurrencesOn } from '@/lib/occurrences';
import { pausedOn } from '@/lib/vacations';
import { HttpError } from './http';
import { doneKeys, readReminders, snoozesOn } from './reminderStore';
import { readVacationList } from './vacationStore';

/**
 * Будильники для «Команд» iOS. Web-push на iPhone не звучит в беззвучном
 * режиме, а будильник «Часов» звонит всегда. Автоматизация «Команд» в
 * заданное время забирает GET /task/api/alarms (ключ в Authorization) и
 * ставит будильник на каждое напоминание «Будильник» в ближайшие сутки.
 * Отданное помечается — запускать команду можно несколько раз в день,
 * будильники не задвоятся. Ключ показывается один раз, в базе — хэш.
 */

type DB = Database.Database;

const hash = (t: string) => createHash('sha256').update(t).digest('hex');

/** Будильники «Команд» настроены (есть ключ) — новые напоминания по умолчанию «Будильником». */
export function alarmsOn(d: DB, userId: string): boolean {
  return !!d.prepare('select 1 from alarm_tokens where user_id = ?').get(userId);
}

export function alarmStatus(d: DB, userId: string) {
  const row = d.prepare('select created_at, last_used from alarm_tokens where user_id = ?').get(userId) as { created_at: string; last_used: string | null } | undefined;
  return { on: !!row, created_at: row?.created_at ?? null, last_used: row?.last_used ?? null };
}

/** Новый ключ (старый перестаёт работать). Возвращается один раз. */
export function alarmCreate(d: DB, userId: string): { token: string } {
  const token = `al_${randomBytes(24).toString('base64url')}`;
  d.prepare(
    `insert into alarm_tokens (user_id, token_hash) values (?, ?)
     on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = datetime('now'), last_used = null`,
  ).run(userId, hash(token));
  return { token };
}

export function alarmDelete(d: DB, userId: string): void {
  d.prepare('delete from alarm_tokens where user_id = ?').run(userId);
}

/** Пояс человека: самое свежее устройство с push, иначе чат Telegram. */
export function userTz(d: DB, userId: string): string {
  const push = d.prepare('select tz from push_subscriptions where user_id = ? order by updated_at desc limit 1').get(userId) as { tz: string } | undefined;
  if (push) return push.tz;
  const tg = d.prepare('select tz from telegram_links where user_id = ?').get(userId) as { tz: string } | undefined;
  return tg?.tz ?? FALLBACK_TZ;
}

export interface AlarmItem {
  /** Местное 'ЧЧ:ММ' — будильник «Часов» сам зазвонит в ближайшие такие часы. */
  time: string;
  title: string;
  day: string;
}

/**
 * Напоминания «Будильник» на ближайшие сутки (с этой минуты до неё же завтра),
 * ещё не отданные и не отмеченные. mark=false — только посмотреть.
 */
export function upcomingAlarms(d: DB, userId: string, now = new Date(), mark = true): AlarmItem[] {
  const lp = localParts(userTz(d, userId), now);
  const tomorrow = addDays(lp.day, 1);
  const vac = readVacationList(d, userId);
  const all = readReminders(d, userId).filter((r) => r.alert === 'alarm' && (!r.household_id || !r.assignee_id || r.assignee_id === userId));
  const out: AlarmItem[] = [];
  for (const day of [lp.day, tomorrow]) {
    const paused = pausedOn(vac, day);
    for (const o of occurrencesOn(all, day, new Set(doneKeys(d, userId, day)), snoozesOn(d, userId, day))) {
      if (o.done || (paused && o.reminder.rule.kind !== 'once')) continue;
      const time = o.snoozedTo ?? o.slot;
      const m = minutesOf(time);
      if (day === lp.day ? m <= lp.minutes : m > lp.minutes) continue;
      const key = o.reminder.household_id ? `alarm:${o.reminder.id}:${userId}` : `alarm:${o.reminder.id}`;
      if (mark) {
        const fresh = d.prepare('insert or ignore into push_sent (reminder_id, day, slot) values (?, ?, ?)').run(key, day, time).changes;
        if (!fresh) continue;
      } else if (d.prepare('select 1 from push_sent where reminder_id = ? and day = ? and slot = ?').get(key, day, time)) {
        continue;
      }
      out.push({ time, title: o.reminder.title.slice(0, 60), day });
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day) || a.time.localeCompare(b.time));
}

/** GET /task/api/alarms от «Команд»: без входа, по ключу. */
export function alarmFeed(d: DB, authHeader: string | null, now = new Date()) {
  const token = (authHeader?.replace(/^Bearer\s+/i, '') ?? '').trim();
  if (!token.startsWith('al_')) throw new HttpError(401, 'Нет ключа. Создайте его в LifeDashboard: Настройки → Уведомления → Будильники.');
  const row = d.prepare('select user_id from alarm_tokens where token_hash = ?').get(hash(token)) as { user_id: string } | undefined;
  if (!row) throw new HttpError(401, 'Ключ не подходит — создайте новый в Настройках.');
  d.prepare("update alarm_tokens set last_used = datetime('now') where user_id = ?").run(row.user_id);
  const alarms = upcomingAlarms(d, row.user_id, now);
  return { alarms, count: alarms.length };
}
