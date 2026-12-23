import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { localParts, validTz } from '@/lib/localTime';
import { AUTO_CLOSE_SEC, cleanSec, topicTag, type FocusBrief, type FocusData, type FocusQuestion, type FocusSession, type FocusTopic } from '@/lib/focus';
import { userTz } from './alarms';

/** «Фокус» в базе (миграция 29): направления, сессии, вопросы. Всё личное. */

type DB = Database.Database;

interface SessionRow {
  id: string;
  topic_id: string | null;
  started_at: string;
  ended_at: string | null;
  paused_at: string | null;
  paused_sec: number;
  distractions: number;
  result: number | null;
  note_id: string | null;
  auto_closed: number;
}

const COLS = 'id, topic_id, started_at, ended_at, paused_at, paused_sec, distractions, result, note_id, auto_closed';

export const iso = (t: number) => new Date(t).toISOString();

function toSession(r: SessionRow, tz: string, now: number): FocusSession {
  return { ...r, auto_closed: !!r.auto_closed, day: localParts(tz, new Date(r.started_at)).day, clean_sec: cleanSec(r, now) };
}

/**
 * Забытая сессия закрывается сама: 3 часа чистого времени или 3 часа на паузе.
 * Конец — ровно на этой границе, чтобы не насчитать лишнего; человек поправит.
 */
export function closeStale(d: DB, userId: string, now: number): void {
  const r = d.prepare(`select ${COLS} from focus_sessions where user_id = ? and ended_at is null`).get(userId) as SessionRow | undefined;
  if (!r) return;
  let end: number | null = null;
  if (r.paused_at) {
    const p = Date.parse(r.paused_at);
    if (now - p >= AUTO_CLOSE_SEC * 1000) end = p;
  } else if (cleanSec(r, now) >= AUTO_CLOSE_SEC) {
    end = Date.parse(r.started_at) + (r.paused_sec + AUTO_CLOSE_SEC) * 1000;
  }
  if (end === null) return;
  d.prepare('update focus_sessions set ended_at = ?, paused_at = null, auto_closed = 1 where id = ?').run(iso(end), r.id);
}

export function readTopics(d: DB, userId: string): FocusTopic[] {
  return (d.prepare('select id, title, unit, archived from focus_topics where user_id = ? order by archived, position, created_at').all(userId) as (Omit<FocusTopic, 'archived'> & { archived: number })[]).map(
    (t) => ({ ...t, archived: !!t.archived }),
  );
}

/** Чистое время законченных сессий по дням начала, за всё время. */
export function focusDays(d: DB, userId: string, tz: string): { day: string; sec: number }[] {
  const rows = d
    .prepare('select started_at, ended_at, paused_at, paused_sec from focus_sessions where user_id = ? and ended_at is not null order by started_at')
    .all(userId) as Pick<SessionRow, 'started_at' | 'ended_at' | 'paused_at' | 'paused_sec'>[];
  // Один форматтер на всех: localParts заводит новый на каждый вызов, на тысячах сессий это заметно.
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: validTz(tz), year: 'numeric', month: '2-digit', day: '2-digit' });
  const by = new Map<string, number>();
  for (const r of rows) {
    const day = fmt.format(new Date(r.started_at));
    by.set(day, (by.get(day) ?? 0) + cleanSec(r, 0));
  }
  return [...by].map(([day, sec]) => ({ day, sec }));
}

export function readFocus(d: DB, userId: string, now = Date.now()): FocusData {
  closeStale(d, userId, now);
  const tz = userTz(d, userId);
  const since = iso(now - 56 * 864e5);
  const rows = d.prepare(`select ${COLS} from focus_sessions where user_id = ? and (started_at >= ? or ended_at is null) order by started_at desc`).all(userId, since) as SessionRow[];
  const sessions = rows.map((r) => toSession(r, tz, now));
  const closedSince = iso(now - 30 * 864e5);
  const questions = d
    .prepare('select id, topic_id, text, created_at, closed_at, note_id from focus_questions where user_id = ? and (closed_at is null or closed_at >= ?) order by closed_at is not null, created_at desc')
    .all(userId, closedSince) as FocusQuestion[];
  return {
    topics: readTopics(d, userId),
    sessions: sessions.filter((s) => s.ended_at),
    running: sessions.find((s) => !s.ended_at) ?? null,
    days: focusDays(d, userId, tz),
    questions,
    now: iso(now),
    today: localParts(tz, new Date(now)).day,
  };
}

/** Для плитки на главной: идёт ли сессия, чистое время сегодня и за 7 дней. */
export function focusBrief(d: DB, userId: string, now = Date.now()): FocusBrief {
  closeStale(d, userId, now);
  const tz = userTz(d, userId);
  const today = localParts(tz, new Date(now)).day;
  const weekAgo = localParts(tz, new Date(now - 6 * 864e5)).day;
  const rows = d.prepare(`select ${COLS} from focus_sessions where user_id = ? and (started_at >= ? or ended_at is null)`).all(userId, iso(now - 8 * 864e5)) as SessionRow[];
  let today_sec = 0;
  let week_sec = 0;
  let running: FocusBrief['running'] = null;
  for (const r of rows) {
    const s = toSession(r, tz, now);
    if (s.day === today) today_sec += s.clean_sec;
    if (s.day >= weekAgo) week_sec += s.clean_sec;
    if (!r.ended_at) {
      const t = r.topic_id ? (d.prepare('select title from focus_topics where id = ?').get(r.topic_id) as { title: string } | undefined) : undefined;
      running = { started_at: r.started_at, paused_at: r.paused_at, paused_sec: r.paused_sec, topic: t?.title ?? null, day: s.day };
    }
  }
  const open = (d.prepare('select count(*) n from focus_questions where user_id = ? and closed_at is null').get(userId) as { n: number }).n;
  return { running, days: focusDays(d, userId, tz), today_sec, week_sec, open_questions: open };
}

/** Чистое время по дням недели [from, to] — для итогов недели. */
export function focusWeek(d: DB, userId: string, from: string, to: string, now = Date.now()): { sec: number; sessions: number; results: { title: string; unit: string; sum: number }[]; closed: number } {
  const tz = userTz(d, userId);
  // С запасом в сутки по краям: день считаем по часовому поясу человека.
  const rows = d
    .prepare(`select ${COLS} from focus_sessions where user_id = ? and ended_at is not null and started_at between ? and ?`)
    .all(userId, `${addDay(from, -1)}T00:00`, `${addDay(to, 1)}T23:59:59.999Z`) as SessionRow[];
  const mine = rows.map((r) => toSession(r, tz, now)).filter((s) => s.day >= from && s.day <= to);
  const topics = new Map(readTopics(d, userId).map((t) => [t.id, t]));
  const byTopic = new Map<string, number>();
  for (const s of mine) if (s.topic_id && s.result !== null && topics.get(s.topic_id)?.unit) byTopic.set(s.topic_id, (byTopic.get(s.topic_id) ?? 0) + s.result);
  const closed = d
    .prepare('select closed_at from focus_questions where user_id = ? and closed_at is not null and closed_at between ? and ?')
    .all(userId, `${addDay(from, -1)}T00:00`, `${addDay(to, 1)}T23:59:59.999Z`)
    .filter((q) => {
      const day = localParts(tz, new Date((q as { closed_at: string }).closed_at)).day;
      return day >= from && day <= to;
    }).length;
  return {
    sec: mine.reduce((n, s) => n + s.clean_sec, 0),
    sessions: mine.length,
    results: [...byTopic].map(([id, sum]) => ({ title: topics.get(id)!.title, unit: topics.get(id)!.unit, sum })),
    closed,
  };
}

function addDay(day: string, n: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
}

export function sessionRow(d: DB, userId: string, id: string | undefined): SessionRow | null {
  if (!id) return null;
  return (d.prepare(`select ${COLS} from focus_sessions where id = ? and user_id = ?`).get(id, userId) as SessionRow | undefined) ?? null;
}

/** Заметка «что понял» с меткой направления. Возвращает id. */
export function addNote(d: DB, userId: string, title: string, body: string, topicTitle: string | null): string {
  const id = randomUUID();
  const tags = ['фокус', ...(topicTitle ? [topicTag(topicTitle)] : [])];
  d.prepare('insert into notes (id, user_id, title, body, tags) values (?, ?, ?, ?, ?)').run(id, userId, title.slice(0, 200), body, JSON.stringify([...new Set(tags)]));
  return id;
}
