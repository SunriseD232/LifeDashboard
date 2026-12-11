import { addDays, weekday } from './recur';

/**
 * Строка «Добавить» над списком дел — без ИИ и без сети: «купить хлеб» —
 * задача; «позвонить маме завтра в 10», «отчёт в пятницу», «врач 15.12 9:30»
 * — напоминание на этот день и время. Время без дня — сегодня (прошло — завтра),
 * день без времени — время «по умолчанию» из настроек.
 */

export type QuickTask = { kind: 'task'; title: string } | { kind: 'rem'; title: string; date: string; time: string };

const WEEKDAYS: [RegExp, number][] = [
  [/^(пн|понедельник\S*)$/, 1],
  [/^(вт|вторник\S*)$/, 2],
  [/^(ср|сред[уаы])$/, 3],
  [/^(чт|четверг\S*)$/, 4],
  [/^(пт|пятниц[уаы])$/, 5],
  [/^(сб|суббот[уаы])$/, 6],
  [/^(вс|воскресень[ея])$/, 0],
];
const MONTHS = ['январ', 'феврал', 'март', 'апрел', 'ма', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

const pad = (n: number) => String(n).padStart(2, '0');

export function parseQuickTask(input: string, today: string, nowMinutes: number, defaultTime: string): QuickTask {
  const words = input.trim().replace(/\s+/g, ' ').split(' ');
  let date: string | null = null;
  let time: string | null = null;
  const keep: string[] = [];
  const lower = (w: string) => w.toLowerCase().replace(/ё/g, 'е').replace(/[,.!?]+$/, '');

  for (let i = 0; i < words.length; i++) {
    const w = lower(words[i]);
    const next = words[i + 1] ? lower(words[i + 1]) : '';
    // «в», «во», «к», «на» перед днём или временем — служебные.
    if (/^(в|во|к|на)$/.test(w) && next && (isTime(next) || isDayWord(next) || /^\d{1,2}$/.test(next))) continue;
    if (w === 'сегодня') {
      date = today;
      continue;
    }
    if (w === 'завтра') {
      date = addDays(today, 1);
      continue;
    }
    if (w === 'послезавтра') {
      date = addDays(today, 2);
      continue;
    }
    const wd = WEEKDAYS.find(([re]) => re.test(w));
    if (wd && !date) {
      const diff = (wd[1] - weekday(today) + 7) % 7 || 7;
      date = addDays(today, diff);
      continue;
    }
    // 15.12 или 15.12.2026
    const dm = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?$/.exec(w);
    if (dm && !date) {
      const d = Number(dm[1]);
      const m = Number(dm[2]);
      if (d >= 1 && d <= 31 && m >= 1 && m <= 12) {
        date = withYear(today, m, d, dm[3]);
        continue;
      }
    }
    // 15 декабря
    if (/^\d{1,2}$/.test(w) && next && MONTHS.some((mo) => next.startsWith(mo)) && !date) {
      const m = MONTHS.findIndex((mo) => next.startsWith(mo)) + 1;
      date = withYear(today, m, Number(w));
      i++;
      continue;
    }
    if (isTime(w) && !time) {
      time = normTime(w);
      continue;
    }
    // «в 10» — час (только после «в»/«к»).
    if (/^\d{1,2}$/.test(w) && !time && i > 0 && /^(в|к)$/.test(lower(words[i - 1])) && Number(w) <= 23) {
      time = `${pad(Number(w))}:00`;
      continue;
    }
    keep.push(words[i]);
  }
  const title = keep.join(' ').replace(/^[\s,–—-]+|[\s,–—-]+$/g, '');
  if (!date && !time) return { kind: 'task', title: input.trim() };
  if (!date) date = time && toMinutes(time) <= nowMinutes ? addDays(today, 1) : today;
  return { kind: 'rem', title: title || input.trim(), date, time: time ?? defaultTime };
}

function isTime(w: string): boolean {
  return /^([01]?\d|2[0-3])[:.][0-5]\d$/.test(w) && !/^\d{1,2}\.\d{1,2}$/.test(w.replace(':', 'x'));
}
function isDayWord(w: string): boolean {
  return w === 'сегодня' || w === 'завтра' || w === 'послезавтра' || WEEKDAYS.some(([re]) => re.test(w));
}
function normTime(w: string): string {
  const [h, m] = w.split(/[:.]/);
  return `${pad(Number(h))}:${m}`;
}
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

/** День и месяц без года — ближайший будущий (прошёл в этом году — следующий). */
function withYear(today: string, m: number, d: number, y?: string): string {
  if (y) return `${y.length === 2 ? `20${y}` : y}-${pad(m)}-${pad(d)}`;
  const yr = Number(today.slice(0, 4));
  const cand = `${yr}-${pad(m)}-${pad(d)}`;
  return cand < today ? `${yr + 1}-${pad(m)}-${pad(d)}` : cand;
}
