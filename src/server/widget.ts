import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import { money as fmt } from '@/lib/currencies';
import { minutesOf } from '@/lib/dates';
import { localParts } from '@/lib/localTime';
import { addDays } from '@/lib/recur';
import { occurrencesOn } from '@/lib/occurrences';
import { isMine } from '@/lib/tasks';
import { isOverdue, sortTasks } from '@/lib/timeline';
import { pausedOn } from '@/lib/vacations';
import { userTz } from './alarms';
import { moneyAllowed, readAccounts, readMoneySettings, readOps } from './moneyStore';
import { doneKeys, readReminders, snoozesOn } from './reminderStore';
import { readSettings } from './settings';
import { readTasks } from './taskStore';
import { readVacationList } from './vacationStore';

/**
 * Данные для виджетов на экране телефона (Scriptable и подобные): дела
 * коротко и последние операции по счетам. Только чтение: без входа, по
 * секретной ссылке /task/api/widget-feed/<ключ>.json. Ключ показывается один
 * раз, в базе — хэш; новый ключ отменяет старый. Ничего не пишет, кроме
 * last_used, — даже повторы «Денег» здесь не проводятся.
 */

type DB = Database.Database;

const PREFIX = 'wg_';
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const MAX_ROWS = 12;
const OPS_DAYS = 60;

export function widgetStatus(d: DB, userId: string) {
  const row = d.prepare('select created_at, last_used from widget_tokens where user_id = ?').get(userId) as { created_at: string; last_used: string | null } | undefined;
  return { on: !!row, created_at: row?.created_at ?? null, last_used: row?.last_used ?? null };
}

/** Новый ключ (старый перестаёт работать). Возвращается один раз. */
export function widgetCreate(d: DB, userId: string): { token: string } {
  const token = `${PREFIX}${randomBytes(24).toString('base64url')}`;
  d.prepare(
    `insert into widget_tokens (user_id, token_hash) values (?, ?)
     on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = datetime('now'), last_used = null`,
  ).run(userId, hash(token));
  return { token };
}

export function widgetDelete(d: DB, userId: string): void {
  d.prepare('delete from widget_tokens where user_id = ?').run(userId);
}

export interface WidgetFeed {
  at: string;
  today: string;
  tasks: {
    /** Напоминания на сегодня по времени, с отметкой «сделано». */
    agenda: { time: string; title: string; done: boolean }[];
    /** Дела без даты: сначала взятые в план на сегодня, потом «Входящие» по важности. */
    todo: { title: string; priority: number; planned: boolean }[];
    open: number;
    overdue: number;
    /** Готовые строки для виджетов, которые не умеют форматировать (KWGT на Android). */
    summary: string;
    lines: string[];
  };
  /** null — раздел «Деньги» не открыт. */
  money: {
    accounts: { name: string; balance_minor: number; currency: string; balance_text: string }[];
    ops: { day: string; kind: string; amount_minor: number; currency: string; title: string; account: string; to_account: string | null; text: string; sum: string }[];
    summary: string;
    lines: string[];
  } | null;
}

export function widgetData(d: DB, userId: string, now = new Date()): WidgetFeed {
  const { day: today } = localParts(userTz(d, userId), now);
  const me = (d.prepare('select login from users where id = ?').get(userId) as { login: string } | undefined)?.login ?? '';

  // Напоминания — как на экране «Дела»: включённые, мои в семье, с отпуском и переносами.
  const reminders = readReminders(d, userId).filter((r) => !r.household_id || !r.assignee_id || r.assignee_id === userId);
  const paused = pausedOn(readVacationList(d, userId), today);
  const agenda = occurrencesOn(reminders, today, new Set(doneKeys(d, userId, today)), snoozesOn(d, userId, today))
    .filter((o) => !(paused && o.reminder.rule.kind !== 'once'))
    .map((o) => ({ time: o.snoozedTo ?? o.slot, title: o.reminder.title.slice(0, 80), done: o.done }))
    .sort((a, b) => minutesOf(a.time) - minutesOf(b.time))
    .slice(0, MAX_ROWS * 2);
  const overdue = reminders.filter((r) => isOverdue(r, today)).length;

  const open = readTasks(d, userId, today).tasks.filter((t) => !t.done_at && isMine(t, me));
  const planned = open.filter((t) => t.plan === today);
  const inbox = sortTasks(open.filter((t) => t.plan !== today && !t.someday));
  const active = planned.length + inbox.length;
  const todo = [...sortTasks(planned), ...inbox]
    .slice(0, MAX_ROWS)
    .map((t) => ({ title: t.title.slice(0, 80), priority: t.priority, planned: t.plan === today }));

  let money: WidgetFeed['money'] = null;
  // «Деньги» скрыты в настройках Главной — и в виджете их нет.
  if (moneyAllowed(userId, me) && readMoneySettings(d, userId) && !readSettings(d, userId).hub.noMoney) {
    const all = readAccounts(d, userId);
    const name = new Map(all.map((a) => [a.id, a.name]));
    money = {
      accounts: all.filter((a) => !a.archived).map((a) => ({ name: a.name, balance_minor: a.balance_minor, currency: a.currency, balance_text: fmt(a.balance_minor, a.currency, { trim: true }) })),
      ops: readOps(d, userId, addDays(today, -OPS_DAYS), today)
        .slice(0, MAX_ROWS)
        .map((o) => {
          const to = o.to_account_id ? name.get(o.to_account_id) ?? null : null;
          const title = (o.kind === 'transfer' || o.kind === 'exchange' ? o.payee || '' : o.payee || o.category_name || o.note || '').slice(0, 60);
          const signed = o.kind === 'expense' ? -o.amount_minor : o.amount_minor;
          const sum = fmt(signed, o.currency, { trim: true, sign: o.kind === 'income' });
          const what = title || (to ? `${name.get(o.account_id) ?? ''} → ${to}` : name.get(o.account_id) ?? '');
          return {
          day: o.day,
          kind: o.kind,
          amount_minor: o.amount_minor,
          currency: o.currency,
          title,
          account: name.get(o.account_id) ?? '',
          to_account: to,
          text: `${sum} · ${what}`,
          sum,
          };
        }),
      summary: '',
      lines: [],
    };
    const main = money.accounts[0];
    money.summary = main ? `${main.name}: ${main.balance_text}` : '';
    money.lines = money.ops.map((o) => o.text);
  }

  const left = agenda.filter((a) => !a.done);
  const summary = `Сегодня ${left.length} · дел ${active}${overdue ? ` · просрочено ${overdue}` : ''}`;
  const lines = [...left.map((a) => `${a.time} ${a.title}`), ...todo.map((t) => `${t.planned ? '☀' : '○'} ${t.title}`)].slice(0, MAX_ROWS);
  return { at: now.toISOString(), today, tasks: { agenda, todo, open: active, overdue, summary, lines }, money };
}

/** GET /task/api/widget-feed/<ключ>.json: без входа. null — нет такого ключа (404, как у календаря). */
export function widgetFeed(d: DB, file: string, now = new Date()): WidgetFeed | null {
  const token = file.replace(/\.json$/, '');
  if (!token.startsWith(PREFIX) || !/^[\w-]{20,64}$/.test(token)) return null;
  const row = d.prepare('select user_id from widget_tokens where token_hash = ?').get(hash(token)) as { user_id: string } | undefined;
  if (!row) return null;
  d.prepare("update widget_tokens set last_used = datetime('now') where user_id = ?").run(row.user_id);
  return widgetData(d, row.user_id, now);
}
