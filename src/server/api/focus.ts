import { randomUUID } from 'node:crypto';
import { fmtNum, MAX_RETRO_MIN } from '@/lib/focus';
import { localParts } from '@/lib/localTime';
import { userTz } from '../alarms';
import { addNote, closeStale, iso, readFocus, sessionRow } from '../focusStore';
import { DAY_RE, HttpError, text, type Ctx } from '../http';

type D = Ctx['d'];

function topicOf(d: D, userId: string, v: unknown): { id: string; title: string; unit: string } | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') throw new HttpError(400, 'Неверное направление.');
  const t = d.prepare('select id, title, unit from focus_topics where id = ? and user_id = ?').get(v, userId) as { id: string; title: string; unit: string } | undefined;
  if (!t) throw new HttpError(404, 'Направление не найдено.');
  return t;
}

function result(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(typeof v === 'string' ? v.replace(',', '.') : v);
  if (!Number.isFinite(n) || n < 0 || n > 100000) throw new HttpError(400, 'Результат — число от 0.');
  return Math.round(n * 100) / 100;
}

const unitOf = (v: unknown) => (text(v, 20, 'Единица', true) ?? '').toLowerCase();

/** «Что понял» и вопросы из окна итога: заметка и строки списка «не понимаю». */
function finishExtras(d: D, userId: string, sessionId: string, topic: { id: string; title: string } | null, b: Ctx['body'], resultLine: string) {
  const understood = text(b.understood, 2000, 'Что понял', true);
  if (understood) {
    const title = topic ? `Что понял · ${topic.title}` : 'Что понял';
    const nid = addNote(d, userId, title, resultLine ? `${understood}\n\n${resultLine}` : understood, topic?.title ?? null);
    d.prepare('update focus_sessions set note_id = ? where id = ?').run(nid, sessionId);
  }
  addQuestions(d, userId, topic?.id ?? null, b.questions);
}

function addQuestions(d: D, userId: string, topicId: string | null, v: unknown) {
  if (v === undefined || v === null) return;
  const list = (Array.isArray(v) ? v : [v]).map((x) => (typeof x === 'string' ? x.trim() : '')).filter(Boolean);
  if (list.length > 10) throw new HttpError(400, 'За раз — до 10 вопросов.');
  const ins = d.prepare('insert into focus_questions (id, user_id, topic_id, text) values (?, ?, ?, ?)');
  for (const q of list) ins.run(randomUUID(), userId, topicId, text(q, 300, 'Вопрос'));
}

/**
 * Где поставить сессию задним числом: внутри того же местного дня (по поясу
 * человека), вокруг полудня, но не позже «сейчас». Начало — не раньше местной
 * полуночи, иначе ранним утром «сегодня» уехало бы во «вчера».
 */
export function retroSpan(day: string, minutes: number, tz: string, now: number): { start: number; end: number } {
  const noonUtc = Date.parse(`${day}T12:00:00Z`);
  const lp = localParts(tz, new Date(noonUtc));
  const shift = lp.minutes - 720 + (lp.day > day ? 1440 : lp.day < day ? -1440 : 0);
  const localNoon = noonUtc - shift * 60_000;
  // Местная полночь — по смещению около неё самой (в дни перевода часов оно другое, чем в полдень).
  const guess = localNoon - 12 * 3600_000;
  const g = localParts(tz, new Date(guess));
  const midnight = g.day === day ? guess - g.minutes * 60_000 : guess + (1440 - g.minutes) * 60_000;
  const len = minutes * 60_000;
  const end = Math.min(now, localNoon + len / 2);
  const start = Math.max(midnight, end - len);
  return { start, end: start + len };
}

function retroDay(v: unknown, today: string): string {
  if (typeof v !== 'string' || !DAY_RE.test(v) || new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) !== v) throw new HttpError(400, 'Неверная дата.');
  if (v > today) throw new HttpError(400, 'Этот день ещё не наступил.');
  return v;
}

const resultLine = (r: number | null, unit: string) => (r !== null && unit ? `Результат: ${fmtNum(r)} ${unit}` : '');

/**
 * «Фокус»: GET /api/focus — всё для экрана.
 *  focus-topics:    POST { title, unit } · PATCH :id { title, unit, archived } · DELETE :id
 *  focus-sessions:  POST { topic_id } — начать (одна идущая на человека);
 *                   POST { topic_id, day, minutes, result, understood, questions } — задним числом;
 *                   PATCH :id { act: 'pause' | 'resume' | 'stop', result, understood, questions }
 *                   PATCH :id { minutes, result, topic_id } — поправить законченную;
 *                   DELETE :id
 *  focus-questions: POST { topic_id, text } · PATCH :id { explanation } — понял (заметка) | { reopen } · DELETE :id
 */
export function focus({ d, userId, method }: Ctx): unknown {
  if (method === 'GET') return readFocus(d, userId);
  return undefined;
}

export function focusTopics({ d, userId, method, body: b, id }: Ctx): unknown {
  if (method === 'POST' && !id) {
    const title = text(b.title, 40, 'Название');
    const pos = ((d.prepare('select max(position) m from focus_topics where user_id = ?').get(userId) as { m: number | null }).m ?? -1) + 1;
    const tid = randomUUID();
    d.prepare('insert into focus_topics (id, user_id, title, unit, position) values (?, ?, ?, ?, ?)').run(tid, userId, title, unitOf(b.unit), pos);
    return { id: tid };
  }
  const t = topicOf(d, userId, id);
  if (!t) throw new HttpError(404, 'Направление не найдено.');
  if (method === 'PATCH') {
    if (b.title !== undefined) d.prepare('update focus_topics set title = ? where id = ?').run(text(b.title, 40, 'Название'), t.id);
    if (b.unit !== undefined) d.prepare('update focus_topics set unit = ? where id = ?').run(unitOf(b.unit), t.id);
    if (b.archived !== undefined) d.prepare('update focus_topics set archived = ? where id = ?').run(b.archived ? 1 : 0, t.id);
    return { ok: true };
  }
  if (method === 'DELETE') {
    // Сессии и вопросы остаются (без направления) — часы не пропадают.
    d.prepare('delete from focus_topics where id = ?').run(t.id);
    return { ok: true };
  }
  return undefined;
}

export function focusSessions({ d, userId, method, body: b, id }: Ctx, now = Date.now()): unknown {
  if (method === 'POST' && !id) {
    const topic = topicOf(d, userId, b.topic_id);
    if (b.minutes === undefined) {
      closeStale(d, userId, now);
      const running = d.prepare('select id from focus_sessions where user_id = ? and ended_at is null').get(userId);
      if (running) throw new HttpError(409, 'Сессия уже идёт — сначала закончите её.');
      const sid = randomUUID();
      d.prepare('insert into focus_sessions (id, user_id, topic_id, started_at) values (?, ?, ?, ?)').run(sid, userId, topic?.id ?? null, iso(now));
      return { id: sid };
    }
    // Задним числом: день и сколько минут чистого времени.
    const tz = userTz(d, userId);
    const day = retroDay(b.day, localParts(tz, new Date(now)).day);
    const min = Number(b.minutes);
    if (!Number.isInteger(min) || min < 1 || min > MAX_RETRO_MIN) throw new HttpError(400, 'Минуты — от 1 до 720.');
    const { start, end } = retroSpan(day, min, tz, now);
    if (end > now + 60_000) throw new HttpError(400, 'С начала дня столько ещё не прошло — проверьте день или минуты.');
    const r = result(b.result);
    const sid = randomUUID();
    d.transaction(() => {
      d.prepare('insert into focus_sessions (id, user_id, topic_id, started_at, ended_at, result) values (?, ?, ?, ?, ?, ?)').run(sid, userId, topic?.id ?? null, iso(start), iso(end), r);
      finishExtras(d, userId, sid, topic, b, resultLine(r, topic?.unit ?? ''));
    })();
    return { id: sid };
  }

  // Забытая сессия закрывается и тут: «Закончить» на вчерашнем экране не насчитает 6 часов.
  closeStale(d, userId, now);
  const s = sessionRow(d, userId, id);
  if (!s) throw new HttpError(404, 'Сессия не найдена.');
  const stale = 'Сессия закрылась сама через 3 часа — поправьте время в списке сессий.';

  if (method === 'PATCH') {
    if (b.act === 'pause') {
      if (s.ended_at) throw new HttpError(409, s.auto_closed ? stale : 'Сессия уже закончена.');
      if (!s.paused_at) d.prepare('update focus_sessions set paused_at = ?, distractions = distractions + 1 where id = ?').run(iso(now), s.id);
      return { ok: true };
    }
    if (b.act === 'resume') {
      if (s.ended_at) throw new HttpError(409, s.auto_closed ? stale : 'Сессия уже закончена.');
      if (s.paused_at) {
        const add = Math.max(0, Math.round((now - Date.parse(s.paused_at)) / 1000));
        d.prepare('update focus_sessions set paused_at = null, paused_sec = paused_sec + ? where id = ?').run(add, s.id);
      }
      return { ok: true };
    }
    const topic = b.topic_id !== undefined ? topicOf(d, userId, b.topic_id) : topicOf(d, userId, s.topic_id);
    if (b.act === 'stop') {
      // Закрылась сама (дольше 3 часов) — итог всё равно сохраняем, время человек поправит.
      if (s.ended_at && s.auto_closed === 1) {
        const r = result(b.result);
        d.transaction(() => {
          // auto_closed = 2: закрылась сама, итог уже записан (повтор — 409, без дублей вопросов).
          d.prepare('update focus_sessions set result = ?, topic_id = ?, auto_closed = 2 where id = ?').run(r, topic?.id ?? null, s.id);
          finishExtras(d, userId, s.id, topic, b, resultLine(r, topic?.unit ?? ''));
        })();
        return { ok: true, auto_closed: true };
      }
      if (s.ended_at) throw new HttpError(409, s.auto_closed ? stale : 'Сессия уже закончена.');
      const r = result(b.result);
      d.transaction(() => {
        // На паузе — конец там, где начали отвлекаться: пауза в чистое время не идёт.
        const end = s.paused_at ? Date.parse(s.paused_at) : now;
        d.prepare('update focus_sessions set ended_at = ?, paused_at = null, result = ?, topic_id = ? where id = ?').run(iso(end), r, topic?.id ?? null, s.id);
        finishExtras(d, userId, s.id, topic, b, resultLine(r, topic?.unit ?? ''));
      })();
      return { ok: true };
    }
    // Правка законченной: минуты чистого времени, результат, направление.
    if (!s.ended_at) throw new HttpError(409, 'Сессия ещё идёт.');
    d.transaction(() => {
      if (b.minutes !== undefined) {
        const min = Number(b.minutes);
        if (!Number.isInteger(min) || min < 1 || min > MAX_RETRO_MIN) throw new HttpError(400, 'Минуты — от 1 до 720.');
        const end = Date.parse(s.started_at) + (s.paused_sec + min * 60) * 1000;
        if (end > Math.max(now, Date.parse(s.ended_at!)) + 60_000) throw new HttpError(400, 'Столько ещё не прошло с начала сессии.');
        d.prepare('update focus_sessions set ended_at = ?, auto_closed = 0 where id = ?').run(iso(end), s.id);
      }
      if (b.result !== undefined) d.prepare('update focus_sessions set result = ? where id = ?').run(result(b.result), s.id);
      if (b.topic_id !== undefined) d.prepare('update focus_sessions set topic_id = ? where id = ?').run(topic?.id ?? null, s.id);
      if (b.ok) d.prepare('update focus_sessions set auto_closed = 0 where id = ?').run(s.id);
    })();
    return { ok: true };
  }
  if (method === 'DELETE') {
    d.prepare('delete from focus_sessions where id = ?').run(s.id);
    return { ok: true };
  }
  return undefined;
}

export function focusQuestions({ d, userId, method, body: b, id }: Ctx, now = Date.now()): unknown {
  if (method === 'POST' && !id) {
    const topic = topicOf(d, userId, b.topic_id);
    const qid = randomUUID();
    d.prepare('insert into focus_questions (id, user_id, topic_id, text) values (?, ?, ?, ?)').run(qid, userId, topic?.id ?? null, text(b.text, 300, 'Вопрос'));
    return { id: qid };
  }
  const q = id
    ? (d.prepare('select id, topic_id, text, closed_at, note_id from focus_questions where id = ? and user_id = ?').get(id, userId) as
        | { id: string; topic_id: string | null; text: string; closed_at: string | null; note_id: string | null }
        | undefined)
    : undefined;
  if (!q) throw new HttpError(404, 'Вопрос не найден.');
  if (method === 'PATCH') {
    if (b.reopen) {
      d.prepare('update focus_questions set closed_at = null where id = ?').run(q.id);
      return { ok: true };
    }
    if (b.text !== undefined && b.explanation === undefined) {
      d.prepare('update focus_questions set text = ? where id = ?').run(text(b.text, 300, 'Вопрос'), q.id);
      return { ok: true };
    }
    // Закрыть можно только своим объяснением — оно и становится конспектом.
    const expl = text(b.explanation, 2000, 'Как понял');
    const topic = topicOf(d, userId, q.topic_id);
    d.transaction(() => {
      const nid = addNote(d, userId, `Понял: ${q.text}`, expl!, topic?.title ?? null);
      d.prepare('update focus_questions set closed_at = ?, note_id = ? where id = ?').run(iso(now), nid, q.id);
    })();
    return { ok: true };
  }
  if (method === 'DELETE') {
    d.prepare('delete from focus_questions where id = ?').run(q.id);
    return { ok: true };
  }
  return undefined;
}
