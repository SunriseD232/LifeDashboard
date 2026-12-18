import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { NextRequest } from 'next/server';
import { money } from '@/lib/currencies';
import { fmtDur } from '@/lib/focus';
import { localParts } from '@/lib/localTime';
import { userTz } from './alarms';
import { hub, type HubItem } from './api/hub';
import { focusSessions } from './api/focus';
import { readFocus } from './focusStore';
import { HttpError, type Ctx } from './http';
import { readMoneySettings } from './moneyStore';

/**
 * Siri и «Команды» iOS: одна фраза — запись без открытия приложения.
 * POST /task/api/shortcut, ключ в Authorization (Bearer sc_…), тело JSON:
 *  { text }              — как «+» на главной: трата, дело, напоминание, покупка, заметка;
 *  { action: 'focus', text? } — «Фокус»: идёт — закончить, нет — начать (text — направление).
 * Ответ — одна строка для «Показать результат» / «Произнести текст».
 * Ключ показывается один раз, в базе — хэш (как у будильников).
 */

type DB = Database.Database;

const hash = (t: string) => createHash('sha256').update(t).digest('hex');

export function shortcutStatus(d: DB, userId: string) {
  const row = d.prepare('select created_at, last_used from shortcut_tokens where user_id = ?').get(userId) as { created_at: string; last_used: string | null } | undefined;
  return { on: !!row, created_at: row?.created_at ?? null, last_used: row?.last_used ?? null };
}

/** Новый ключ (старый перестаёт работать). Возвращается один раз. */
export function shortcutCreate(d: DB, userId: string): { token: string } {
  const token = `sc_${randomBytes(24).toString('base64url')}`;
  d.prepare(
    `insert into shortcut_tokens (user_id, token_hash) values (?, ?)
     on conflict (user_id) do update set token_hash = excluded.token_hash, created_at = datetime('now'), last_used = null`,
  ).run(userId, hash(token));
  return { token };
}

export function shortcutDelete(d: DB, userId: string): void {
  d.prepare('delete from shortcut_tokens where user_id = ?').run(userId);
}

export function shortcutUser(d: DB, authHeader: string | null): string {
  const token = (authHeader?.replace(/^Bearer\s+/i, '') ?? '').trim();
  if (!token.startsWith('sc_')) throw new HttpError(401, 'Нет ключа. Создайте его в LifeDashboard: Настройки → Siri и «Команды».');
  const row = d.prepare('select user_id from shortcut_tokens where token_hash = ?').get(hash(token)) as { user_id: string } | undefined;
  if (!row) throw new HttpError(401, 'Ключ не подходит — создайте новый в Настройках → Siri и «Команды».');
  d.prepare("update shortcut_tokens set last_used = datetime('now') where user_id = ?").run(row.user_id);
  return row.user_id;
}

/** Что записали — коротко, для ответа Siri. */
export function describe(items: HubItem[], base: string): string {
  const parts = items.map((it) => {
    switch (it.type) {
      case 'money': {
        const m = it.draft;
        const sum = m.amount_minor ? money(m.amount_minor, m.currency || base, { trim: true }) : '';
        return `${m.kind === 'income' ? 'доход' : 'трата'} ${sum}${m.payee ? ` · ${m.payee}` : ''}`.trim();
      }
      case 'task':
        return `дело «${it.title}»`;
      case 'reminder':
        return `напоминание «${it.title}»${it.times[0] ? ` в ${it.times[0]}` : ''}`;
      case 'note':
        return `заметка «${it.title || it.body.slice(0, 40)}»`;
      case 'shopping':
        return `купить: ${it.name}`;
    }
    return '';
  });
  const text = parts.filter(Boolean).join('; ');
  return `Записал: ${text}.`.replace(/\s+/g, ' ');
}

/** Запрос от «Команд»: записать фразу или включить/выключить фокус. Возвращает строку-ответ. */
export async function shortcutIncoming(d: DB, req: NextRequest, authHeader: string | null, body: Record<string, unknown>, now = Date.now()): Promise<string> {
  const userId = shortcutUser(d, authHeader);
  const ctx = (id: string, b: Record<string, unknown>, method = 'POST'): Ctx => ({ req, d, userId, method, body: b, id });
  const said = typeof body.text === 'string' ? body.text.trim().slice(0, 4000) : '';

  if (body.action === 'focus') {
    const f = readFocus(d, userId, now);
    if (f.running) {
      const r = f.running;
      focusSessions({ ...ctx(r.id, { act: 'stop' }, 'PATCH') }, now);
      const done = readFocus(d, userId, now + 1).sessions.find((s) => s.id === r.id);
      return `Фокус закончен: ${fmtDur(done?.clean_sec ?? r.clean_sec)} чистого времени. Итог можно дописать в приложении.`;
    }
    const active = f.topics.filter((t) => !t.archived);
    const wanted = said.toLowerCase();
    // Названное направление («японский»), иначе то, с которым занимались в прошлый раз.
    const topic =
      (wanted && active.find((t) => wanted.includes(t.title.toLowerCase()) || t.title.toLowerCase().includes(wanted))) ||
      active.find((t) => t.id === f.sessions[0]?.topic_id) ||
      null;
    focusSessions(ctx('', { topic_id: topic?.id ?? null }), now);
    return `Фокус начат${topic ? `: ${topic.title}` : ''}. Скажите ту же команду, чтобы закончить.`;
  }

  if (!said) throw new HttpError(400, 'Скажите, что записать: например, «кофе 350» или «завтра в 9 позвонить врачу».');
  const today = localParts(userTz(d, userId), new Date(now)).day;
  const { items } = (await hub(ctx('parse', { text: said, today }))) as { items: HubItem[] };
  // Счёт «как в прошлый раз»: в приложении его помнит браузер, здесь — последняя трата.
  const last = d
    .prepare("select o.account_id from money_ops o join money_accounts a on a.id = o.account_id and a.archived = 0 where o.user_id = ? and o.kind = 'expense' order by o.day desc, o.created_at desc limit 1")
    .get(userId) as { account_id: string } | undefined;
  await hub(ctx('save', { items, money_account: last?.account_id ?? null }));
  const base = readMoneySettings(d, userId)?.base_currency ?? 'RUB';
  return describe(items, base);
}
