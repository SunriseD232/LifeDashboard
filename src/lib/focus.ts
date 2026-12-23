/**
 * «Фокус»: чистые часы, результат, «что понял» и список «не понимаю».
 * Общее для сервера и экрана — типы, счёт чистого времени, шаблоны направлений.
 *
 * Сессия идёт на сервере: в базе начало, конец, паузы («Отвлёкся»). Закрыли
 * вкладку или перешли с телефона на компьютер — она продолжается. Забыли
 * остановить — через AUTO_CLOSE_SEC чистого времени (или столько же на паузе)
 * она закрывается сама и просит поправить время.
 */

export interface FocusTopic {
  id: string;
  title: string;
  /** Единица результата («слова», «задачи»); пусто — без числа. */
  unit: string;
  archived: boolean;
}

export interface FocusSession {
  id: string;
  topic_id: string | null;
  started_at: string;
  ended_at: string | null;
  paused_at: string | null;
  paused_sec: number;
  distractions: number;
  result: number | null;
  note_id: string | null;
  /** Закрыта сама — время стоит проверить. */
  auto_closed: boolean;
  /** День начала по часовому поясу человека. */
  day: string;
  /** Чистые секунды (у идущей — на момент ответа сервера). */
  clean_sec: number;
}

export interface FocusQuestion {
  id: string;
  topic_id: string | null;
  text: string;
  created_at: string;
  closed_at: string | null;
  note_id: string | null;
}

export interface FocusData {
  topics: FocusTopic[];
  /** Сессии за последние 8 недель, свежие первыми. */
  sessions: FocusSession[];
  running: FocusSession | null;
  /** Чистое время по дням за всё время (без идущей сессии) — для «Активности». */
  days: { day: string; sec: number }[];
  /** Открытые вопросы и закрытые за 30 дней. */
  questions: FocusQuestion[];
  /** Время сервера — от него идёт таймер на экране (часы телефона могут врать). */
  now: string;
  today: string;
}

/** Коротко для плитки на главной (в /api/state). */
export interface FocusBrief {
  running: { started_at: string; paused_at: string | null; paused_sec: number; topic: string | null; day: string } | null;
  /** Чистое время по дням за всё время, без идущей сессии — для «Активности». */
  days: { day: string; sec: number }[];
  today_sec: number;
  week_sec: number;
  open_questions: number;
}

export const AUTO_CLOSE_SEC = 3 * 3600;
export const MAX_RETRO_MIN = 12 * 60;

export const TOPIC_TEMPLATES: { title: string; unit: string }[] = [
  { title: 'Язык', unit: 'слова' },
  { title: 'Программирование', unit: 'задачи' },
  { title: 'Курс', unit: 'уроки' },
  { title: 'Чтение', unit: 'страницы' },
  { title: 'Проект', unit: '' },
];

const ms = (iso: string) => Date.parse(iso);

/** Чистые секунды сессии на момент now (у законченной — до конца). */
export function cleanSec(s: Pick<FocusSession, 'started_at' | 'ended_at' | 'paused_at' | 'paused_sec'>, now: number): number {
  const end = s.ended_at ? ms(s.ended_at) : now;
  const pausedNow = s.paused_at && !s.ended_at ? Math.max(0, now - ms(s.paused_at)) / 1000 : 0;
  return Math.max(0, Math.round((end - ms(s.started_at)) / 1000 - s.paused_sec - pausedNow));
}

/** «1 ч 20 мин», «35 мин», «0 мин». */
export function fmtDur(sec: number): string {
  const m = Math.round(sec / 60);
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} мин`;
  return r ? `${h} ч ${r} мин` : `${h} ч`;
}

/** Часы на таймере: «0:07:42». */
export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Метка заметки из названия направления: строчными, до 30 символов. */
export function topicTag(title: string): string {
  return title.trim().toLowerCase().slice(0, 30).trim() || 'фокус';
}

/** Число результата для людей: 12, 2,5. */
export function fmtNum(n: number): string {
  return n.toLocaleString('ru-RU', { maximumFractionDigits: 2 });
}
