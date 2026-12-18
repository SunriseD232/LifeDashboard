import type Database from 'better-sqlite3';
import { money } from '@/lib/currencies';
import { plural } from '@/lib/dates';
import { addDays, weekday } from '@/lib/recur';
import { recordSetIds } from '@/lib/workouts';
import { userLogin } from '@/lib/auth';
import { flow } from './moneyReport';
import { moneyAllowed, readCategories, readMoneySettings } from './moneyStore';
import { scopeOf } from './kitchenStore';
import { readWorkouts } from './workoutStore';
import { focusWeek } from './focusStore';
import { fmtDur, fmtNum } from '@/lib/focus';

/**
 * Итоги недели по всем разделам одним экраном (/task/week) и сообщением в
 * воскресенье вечером: дела, деньги, тренировки, покупки. Раздел без данных
 * за неделю не показываем.
 */

type DB = Database.Database;

export interface WeekSummary {
  from: string;
  to: string;
  title: string;
  tasks: { done: number; reminders: number; best_day: string | null } | null;
  money: { spend: number; prev: number; change: number | null; top: string | null; top_minor: number; need_no: number; currency: string } | null;
  gym: { count: number; records: number; prev: number } | null;
  kitchen: { bought: number } | null;
  focus: { sec: number; prev: number; sessions: number; results: { title: string; unit: string; sum: number }[]; closed: number } | null;
}

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const dm = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** Неделя Пн–Вс, в которую попадает day. */
export function weekOf(day: string): { from: string; to: string } {
  const from = addDays(day, -((weekday(day) + 6) % 7));
  return { from, to: addDays(from, 6) };
}

export function weekSummary(d: DB, userId: string, day: string): WeekSummary {
  const { from, to } = weekOf(day);
  const prevFrom = addDays(from, -7);
  const prevTo = addDays(from, -1);

  // Дела: отмеченные задачи (task_log) и напоминания (reminder_done) — и лучший день.
  const taskDays = d.prepare('select day, count(*) n from task_log where user_id = ? and day between ? and ? group by day').all(userId, from, to) as { day: string; n: number }[];
  const remDays = d.prepare('select day, count(*) n from reminder_done where user_id = ? and day between ? and ? group by day').all(userId, from, to) as { day: string; n: number }[];
  const perDay = new Map<string, number>();
  for (const r of [...taskDays, ...remDays]) perDay.set(r.day, (perDay.get(r.day) ?? 0) + r.n);
  const done = taskDays.reduce((s, r) => s + r.n, 0);
  const reminders = remDays.reduce((s, r) => s + r.n, 0);
  const best = [...perDay].sort((a, b) => b[1] - a[1])[0];

  let moneyPart: WeekSummary['money'] = null;
  const ms = moneyAllowed(userId, userLogin(userId)) ? readMoneySettings(d, userId) : null;
  if (ms) {
    const f = flow(d, userId, prevFrom, to, 'all');
    const dayOf = (op: string) => f.ops.get(op)!.day;
    const cur = f.parts.filter((p) => dayOf(p.op_id) >= from);
    const prev = f.parts.filter((p) => dayOf(p.op_id) < from);
    const spend = cur.reduce((s, p) => s + p.base_minor, 0);
    const prevSpend = prev.reduce((s, p) => s + p.base_minor, 0);
    if (spend || prevSpend) {
      const byCat = new Map<string | null, number>();
      for (const p of cur) byCat.set(p.category_id, (byCat.get(p.category_id) ?? 0) + p.base_minor);
      const top = [...byCat].filter(([id]) => id).sort((a, b) => b[1] - a[1])[0];
      const names = new Map(readCategories(d, userId).map((c) => [c.id, c.name]));
      moneyPart = {
        spend,
        prev: prevSpend,
        change: prevSpend ? Math.round(((spend - prevSpend) / prevSpend) * 100) : null,
        top: top ? (names.get(top[0]!) ?? null) : null,
        top_minor: top ? top[1] : 0,
        need_no: cur.filter((p) => f.ops.get(p.op_id)!.need === false).reduce((s, p) => s + p.base_minor, 0),
        currency: ms.base_currency,
      };
    }
  }

  const ws = readWorkouts(d, userId);
  const records = recordSetIds(ws);
  const thisWeek = ws.filter((w) => w.day >= from && w.day <= to);
  const gym = thisWeek.length || ws.some((w) => w.day >= prevFrom && w.day <= prevTo)
    ? {
        count: thisWeek.length,
        records: thisWeek.reduce((n, w) => n + w.exercises.reduce((m, e) => m + e.sets.filter((s) => records.has(s.id)).length, 0), 0),
        prev: ws.filter((w) => w.day >= prevFrom && w.day <= prevTo).length,
      }
    : null;

  const bought = (d.prepare('select count(*) n from fridge_items where scope = ? and bought between ? and ?').get(scopeOf(d, userId), from, to) as { n: number }).n;

  const fw = focusWeek(d, userId, from, to);
  const fPrev = focusWeek(d, userId, prevFrom, prevTo).sec;
  const focus = fw.sec || fw.closed || fPrev ? { sec: fw.sec, prev: fPrev, sessions: fw.sessions, results: fw.results, closed: fw.closed } : null;

  return {
    from,
    to,
    title: `${dm(from)} — ${dm(to)}`,
    tasks: done || reminders ? { done, reminders, best_day: best && best[1] > 1 ? best[0] : null } : null,
    money: moneyPart,
    gym,
    kitchen: bought ? { bought } : null,
    focus,
  };
}

const WD = ['воскресенье', 'понедельник', 'вторник', 'среду', 'четверг', 'пятницу', 'субботу'];

/** Строки для push и Telegram. */
export function weekLines(s: WeekSummary): string[] {
  const out: string[] = [];
  if (s.tasks) {
    out.push(`Дела: сделано ${s.tasks.done + s.tasks.reminders}${s.tasks.best_day ? `, больше всего — в ${WD[weekday(s.tasks.best_day)]}` : ''}.`);
  }
  if (s.money) {
    const m = s.money;
    const ch = m.change === null ? '' : m.change > 0 ? ` (+${m.change}% к прошлой)` : m.change < 0 ? ` (−${-m.change}% к прошлой)` : '';
    out.push(`Траты: ${money(m.spend, m.currency, { whole: true })}${ch}${m.top ? `, больше всего — ${m.top}` : ''}.`);
    if (m.need_no) out.push(`«Можно было без»: ${money(m.need_no, m.currency, { whole: true })}.`);
  }
  if (s.gym) out.push(`Тренировки: ${s.gym.count}${s.gym.records ? `, рекордов — ${s.gym.records}` : ''}${s.gym.prev && s.gym.count !== s.gym.prev ? ` (на прошлой — ${s.gym.prev})` : ''}.`);
  if (s.focus) {
    const f = s.focus;
    const res = f.results.map((r) => `${r.title} — ${fmtNum(r.sum)} ${r.unit}`).join(', ');
    out.push(`Фокус: ${fmtDur(f.sec)} чистого времени${f.prev && f.prev !== f.sec ? ` (на прошлой — ${fmtDur(f.prev)})` : ''}${res ? `; ${res}` : ''}${f.closed ? `; понято вопросов — ${f.closed}` : ''}.`);
  }
  if (s.kitchen) out.push(`Кухня: из чеков — ${plural(s.kitchen.bought, 'продукт', 'продукта', 'продуктов')}.`);
  return out;
}
