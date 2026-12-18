import { addDays, weekday } from './recur';

/**
 * Строка «Добавить» над списком дел — без ИИ и без сети: «купить хлеб» —
 * задача; «позвонить маме завтра в 10», «отчёт в пятницу», «врач 15.12 9:30»
 * — напоминание на этот день и время. Время без дня — сегодня (прошло — завтра),
 * день без времени — время «по умолчанию» из настроек.
 *
 * Осторожно с ложными срабатываниями: «купить 3 мандарина», «молоко 1.5 л»,
 * «в 3 подъезде» должны остаться задачами — поэтому месяцы только полными
 * словами, дата через точку — только с двузначным месяцем, а «в 10» — час,
 * лишь если дальше ничего нет или идёт «утра/вечера», день или время.
 */

export type QuickTask = { kind: 'task'; title: string } | { kind: 'rem'; title: string; date: string; time: string };

const WEEKDAYS: [RegExp, number][] = [
  [/^(пн|понедельник|понедельника)$/, 1],
  [/^(вт|вторник|вторника)$/, 2],
  [/^(ср|среда|среду|среды)$/, 3],
  [/^(чт|четверг|четверга)$/, 4],
  [/^(пт|пятница|пятницу|пятницы)$/, 5],
  [/^(сб|суббота|субботу|субботы)$/, 6],
  [/^(вс|воскресенье|воскресенья)$/, 0],
];
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const DAYPART: Record<string, number> = { утра: 0, ночи: 0, дня: 12, вечера: 12 };
/** Час с частью суток: «12 ночи» — 00, «7 вечера» — 19, «12 дня» — 12. */
const withPart = (n: number, part: string | undefined) => (part === 'ночи' && n === 12 ? 0 : part && part in DAYPART && n < 12 ? n + DAYPART[part] : n);

const pad = (n: number) => String(n).padStart(2, '0');
const lower = (w: string) => w.toLowerCase().replace(/ё/g, 'е').replace(/[,!?]+$/, '').replace(/\.$/, '');
const isDayWord = (w: string) => w === 'сегодня' || w === 'завтра' || w === 'послезавтра' || WEEKDAYS.some(([re]) => re.test(w));
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** «10:30» всегда; «10.30» — только после «в»: иначе это цена или объём («сок 1.45»), а «к 15.12» — дата. */
function timeOf(w: string, afterPrep: boolean): string | null {
  const m = /^([01]?\d|2[0-3])([:.])([0-5]\d)$/.exec(w);
  if (!m) return null;
  if (m[2] === '.' && !afterPrep) return null;
  return `${pad(Number(m[1]))}:${m[3]}`;
}

/** «15.12», «01.02.27» — месяц двумя цифрами и настоящий день месяца. */
function dateOf(w: string, today: string): string | null {
  const m = /^(\d{1,2})\.(\d{2})(?:\.(\d{2}|\d{4}))?$/.exec(w);
  if (!m) return null;
  return withYear(today, Number(m[2]), Number(m[1]), m[3]);
}

export function parseQuickTask(input: string, today: string, nowMinutes: number, defaultTime: string): QuickTask {
  const words = input.trim().replace(/\s+/g, ' ').split(' ');
  const lw = words.map(lower);
  // «каждый пн» — это повтор: строкой его не завести, пусть уточнят в окне.
  if (lw.some((w) => /^(каждый|каждую|каждое|каждые|ежедневно|еженедельно)$/.test(w))) return { kind: 'task', title: input.trim() };
  // Дата через точку («15.12») без предлога — только рядом со временем: иначе это часто цена («скидка 20.10»).
  const clock = (w: string | undefined) => !!w && /^([01]?\d|2[0-3]):[0-5]\d$/.test(w);
  // «Рядом» — соседнее слово или через предлог: «врач 15.12 9:30», «15.12 в 18:00».
  const nearClock = (i: number) => clock(lw[i + 1]) || clock(lw[i - 1]) || (/^(в|к|до)$/.test(lw[i + 1] ?? '') && clock(lw[i + 2]));
  let date: string | null = null;
  let time: string | null = null;
  const keep: string[] = [];

  /** «в 10» — час: дальше ничего, «утра/вечера», день недели или время; или перед «в» — день («завтра в 10 позвонить»). */
  const hourAt = (i: number): string | null => {
    const n = /^\d{1,2}$/.test(lw[i]) ? Number(lw[i]) : NaN;
    if (!(n >= 0 && n <= 23)) return null;
    const next = lw[i + 1];
    if (isDayWord(lw[i - 2] ?? '') && !(next !== undefined && next in DAYPART)) return `${pad(n)}:00`;
    // Дальше — «в пн», «в пятницу»: тоже время.
    const nextDay = next !== undefined && /^(в|во)$/.test(next) && isDayWord(lw[i + 2] ?? '');
    if (next !== undefined && !(next in DAYPART) && !isDayWord(next) && !nextDay && !/^\d{1,2}\.\d{2}$/.test(next)) return null;
    return `${pad(withPart(n, next))}:00`;
  };

  for (let i = 0; i < words.length; i++) {
    const w = lw[i];
    const prep = /^(в|во|к|на|до)$/.test(w);
    if (prep && i + 1 < words.length) {
      const next = lw[i + 1];
      // Предлог уходит из названия, только если за ним действительно день или время.
      const monthDate = /^\d{1,2}$/.test(next) && MONTHS.includes(lw[i + 2] ?? '');
      if (isDayWord(next) || timeOf(next, w === 'в' || w === 'во') || monthDate || (!time && (w === 'в' || w === 'к') && hourAt(i + 1)) || (!date && w !== 'в' && dateOf(next, today))) continue;
      keep.push(words[i]);
      continue;
    }
    const afterPrep = i > 0 && /^(в|к)$/.test(lw[i - 1]);
    const afterV = i > 0 && /^(в|во)$/.test(lw[i - 1]);
    if (w === 'сегодня' && !date) {
      date = today;
      continue;
    }
    if (w === 'завтра' && !date) {
      date = addDays(today, 1);
      continue;
    }
    if (w === 'послезавтра' && !date) {
      date = addDays(today, 2);
      continue;
    }
    const wd = WEEKDAYS.find(([re]) => re.test(w));
    if (wd && !date) {
      const diff = (wd[1] - weekday(today) + 7) % 7 || 7;
      date = addDays(today, diff);
      continue;
    }
    if (!time) {
      const t = timeOf(w, afterV);
      if (t) {
        time = t;
        continue;
      }
    }
    // Дата через точку: после предлога, с годом или рядом со временем «9:30».
    const datePrep = i > 0 && /^(на|к|до)$/.test(lw[i - 1]);
    if (!date && (datePrep || nearClock(i) || /^\d{1,2}\.\d{2}\.\d+$/.test(w))) {
      const dm = dateOf(w, today);
      if (dm) {
        date = dm;
        continue;
      }
    }
    // «15 декабря»
    if (!date && /^\d{1,2}$/.test(w) && MONTHS.includes(lw[i + 1] ?? '')) {
      const dm = withYear(today, MONTHS.indexOf(lw[i + 1]) + 1, Number(w));
      if (dm) {
        date = dm;
        i++;
        continue;
      }
    }
    if (!time && afterPrep) {
      const h = hourAt(i);
      if (h) {
        time = h;
        if (lw[i + 1] in DAYPART) i++;
        continue;
      }
    }
    keep.push(words[i]);
  }
  const title = keep.join(' ').replace(/^[\s,–—-]+|[\s,–—-]+$/g, '');
  if ((!date && !time) || !title || (date && date < today)) return { kind: 'task', title: input.trim() };
  if (!date) date = time && toMinutes(time) <= nowMinutes ? addDays(today, 1) : today;
  if (!time) {
    // Сегодня, а время «по умолчанию» уже прошло — ближайший целый час.
    time = date === today && toMinutes(defaultTime) <= nowMinutes ? (nowMinutes < 23 * 60 ? `${pad(Math.floor(nowMinutes / 60) + 1)}:00` : '23:59') : defaultTime;
  }
  return { kind: 'rem', title, date, time };
}

/** День и месяц без года — ближайший будущий; несуществующая дата — null. */
function withYear(today: string, m: number, d: number, y?: string): string | null {
  if (m < 1 || m > 12 || d < 1) return null;
  const valid = (yr: number) => d <= new Date(Date.UTC(yr, m, 0)).getUTCDate();
  if (y) {
    const yr = y.length === 2 ? 2000 + Number(y) : Number(y);
    return valid(yr) ? `${yr}-${pad(m)}-${pad(d)}` : null;
  }
  const yr = Number(today.slice(0, 4));
  for (const cand of [yr, yr + 1, yr + 2, yr + 3, yr + 4]) {
    const s = `${cand}-${pad(m)}-${pad(d)}`;
    if (valid(cand) && s >= today) return s;
  }
  return null;
}
