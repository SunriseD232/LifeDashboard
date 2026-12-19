import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';
import { fetch as undiciFetch, FormData, ProxyAgent } from 'undici';
import { db } from '@/lib/db';
import { hm, localParts, validTz } from '@/lib/localTime';
import { findReminder } from './reminderStore';
import { userTz } from './alarms';
import { markDone, snooze } from './reminderMarks';

/**
 * Telegram-бот LifeDashboard: напоминания с кнопками «Сделано» и «Через час»
 * и итог дня — для тех, кому push на телефоне незаметен.
 *
 * Токен — TELEGRAM_BOT_TOKEN в .env (без него бот выключен). С сервера
 * api.telegram.org напрямую не открывается, поэтому ходим через прокси
 * (TELEGRAM_PROXY_URL, иначе AI_PROXY_URL). Входящие — long polling
 * (getUpdates) из того же процесса, что и рассылка: вебхук не нужен, offset
 * хранится в базе. Один токен — один опрашивающий процесс, иначе Telegram
 * отвечает 409: не запускайте боевой токен на машине разработчика.
 *
 * Привязка: в Настройках — одноразовый код (15 минут, в базе — хэш) и ссылка
 * t.me/<бот>?start=<код>; человек жмёт «Start», бот запоминает чат.
 */

type DB = Database.Database;

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const CODE_TTL_MIN = 15;
const CALL_MS = 10_000;
const POLL_S = 25;
/** Дольше не ждём между неудачными опросами: кнопки в чате должны отвечать. */
const POLL_PAUSE_MAX = 10_000;

export function tgConfigured(): boolean {
  return !!process.env.TELEGRAM_BOT_TOKEN;
}

let agent: ProxyAgent | null = null;
function dispatcher(): ProxyAgent | undefined {
  const proxy = process.env.TELEGRAM_PROXY_URL || process.env.AI_PROXY_URL;
  if (!proxy) return undefined;
  if (!agent) agent = new ProxyAgent(proxy);
  return agent;
}

/**
 * Туннель за прокси переключился или оборвался — старые соединения в пуле
 * мёртвые, и опрос часами упирался в таймауты. Бросаем пул, следующий
 * вызов откроет новый.
 */
function dropAgent(used: ProxyAgent | undefined): void {
  // Только тот пул, на котором случилась ошибка: новый, открытый соседним
  // запросом, не трогаем (иначе один таймаут обрывал бы цепочкой всё).
  if (!used || agent !== used) return;
  agent = null;
  used.destroy().catch(() => undefined);
}

/** До Telegram запрос точно не дошёл: прокси не соединился или туннель не ответил. */
const NOT_SENT = new Set(['UND_ERR_CONNECT_TIMEOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'ENOTFOUND']);

/** Ошибка без адреса: в адресе API лежит токен, в лог его нельзя. */
class TgError extends Error {
  constructor(
    method: string,
    readonly code: number,
    description: string,
    /** 429: через сколько секунд можно снова. */
    readonly retryAfter = 0,
    /** Сеть упала до того, как запрос ушёл, — можно повторить без дубля. */
    readonly notSent = false,
  ) {
    super(`telegram ${method}: ${code ? `${code} ` : ''}${description}`.replaceAll(process.env.TELEGRAM_BOT_TOKEN || '\0', '***'));
  }
}

async function call<T>(method: string, params: Record<string, unknown>, timeoutMs = CALL_MS): Promise<T> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new TgError(method, 0, 'нет токена');
  let res: Awaited<ReturnType<typeof undiciFetch>>;
  const used = dispatcher();
  try {
    res = await undiciFetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      dispatcher: used,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const err = e as Error & { cause?: { code?: unknown; message?: string; cause?: { message?: string } } };
    // Прокси ответил не 200 на CONNECT (туннель не поднялся): undici отдаёт
    // «Request was cancelled.», а настоящая причина — глубже.
    const tunnel = /HTTP Tunneling/.test(`${err.cause?.message} ${err.cause?.cause?.message}`);
    const code = tunnel ? 'туннель' : typeof err.cause?.code === 'string' ? err.cause.code : '';
    // Пул оборвали мы сами (dropAgent) — сам пул не виноват.
    if (code !== 'UND_ERR_DESTROYED' && (err.name === 'TimeoutError' || code)) dropAgent(used);
    const notSent = tunnel || NOT_SENT.has(code);
    throw new TgError(method, 0, err.name === 'TimeoutError' ? 'нет ответа' : code || err.name || 'сеть', 0, notSent);
  }
  const json = (await res.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string; error_code?: number; parameters?: { retry_after?: number } } | null;
  if (!json?.ok) {
    // Ответ пришёл через туннель — значит, от Telegram, и запрос мог дойти:
    // повторяем только 429 (send), иначе возможен дубль.
    throw new TgError(method, json?.error_code ?? res.status, json?.description ?? 'ошибка', json?.parameters?.retry_after ?? 0);
  }
  return json.result as T;
}

/** Паузы между повторами отправки (мс); в тестах — нули. */
export const tgRetry = { delays: [3_000, 10_000, 30_000] };

/**
 * Отправка, которая переживает моргнувший прокси: повторяем, только когда
 * запрос точно не дошёл (иначе пришло бы два одинаковых сообщения) или
 * Telegram сам попросил подождать (429).
 */
async function send<T>(method: string, params: Record<string, unknown>): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await call<T>(method, params);
    } catch (e) {
      const again = e instanceof TgError && (e.notSent || e.code === 429);
      if (!again || i >= tgRetry.delays.length) throw e;
      const wait = e.code === 429 && e.retryAfter ? e.retryAfter * 1000 : tgRetry.delays[i];
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

/** Файл в чат (sendDocument, multipart): ночная копия базы. Лимит Telegram для бота — 50 МБ. */
export async function tgSendDocument(chatId: string, filename: string, bytes: Uint8Array, caption: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new TgError('sendDocument', 0, 'нет токена');
  const form = new FormData();
  form.set('chat_id', chatId);
  form.set('caption', caption);
  form.set('disable_notification', 'true');
  form.set('document', new Blob([new Uint8Array(bytes)]), filename);
  let res: Awaited<ReturnType<typeof undiciFetch>>;
  try {
    res = await undiciFetch(`https://api.telegram.org/bot${token}/sendDocument`, {
      method: 'POST',
      body: form,
      dispatcher: dispatcher(),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    const err = e as Error & { cause?: { code?: string } };
    throw new TgError('sendDocument', 0, err.name === 'TimeoutError' ? 'нет ответа' : err.cause?.code || err.name || 'сеть');
  }
  const json = (await res.json().catch(() => null)) as { ok?: boolean; description?: string; error_code?: number } | null;
  if (!json?.ok) throw new TgError('sendDocument', json?.error_code ?? res.status, json?.description ?? 'ошибка');
}

// ---------------------------------------------------------------- привязка

let username: string | null = null;
async function botName(): Promise<string> {
  if (!username) username = (await call<{ username: string }>('getMe', {})).username;
  return username;
}

function linkOf(d: DB, userId: string): { chat_id: string; tz: string } | null {
  return (d.prepare('select chat_id, tz from telegram_links where user_id = ?').get(userId) as { chat_id: string; tz: string } | undefined) ?? null;
}

export function tgStatus(d: DB, userId: string) {
  const link = d.prepare('select created_at from telegram_links where user_id = ?').get(userId) as { created_at: string } | undefined;
  return { configured: tgConfigured(), linked: !!link, since: link?.created_at ?? null };
}

/** Новый код привязки — ссылка на бота. Старые коды этого человека больше не работают. */
export async function tgLinkUrl(d: DB, userId: string, tz: unknown): Promise<{ url: string; bot: string }> {
  const bot = await botName();
  const code = randomBytes(18).toString('base64url');
  d.transaction(() => {
    d.prepare("delete from telegram_codes where user_id = ? or expires_at < datetime('now')").run(userId);
    d.prepare(`insert into telegram_codes (code_hash, user_id, tz, expires_at) values (?, ?, ?, datetime('now', '+${CODE_TTL_MIN} minutes'))`).run(hash(code), userId, validTz(tz));
  })();
  return { url: `https://t.me/${bot}?start=${code}`, bot };
}

export function tgUnlink(d: DB, userId: string): void {
  d.prepare('delete from telegram_links where user_id = ?').run(userId);
  d.prepare('delete from telegram_msgs where user_id = ?').run(userId);
}

/** Пояс берём с устройства, где включали push, — оно свежее. */
export function tgTimezones(d: DB): Map<string, string> {
  const out = new Map<string, string>();
  for (const r of d.prepare('select user_id, tz from telegram_links').all() as { user_id: string; tz: string }[]) out.set(r.user_id, r.tz);
  return out;
}

// ---------------------------------------------------------------- отправка

interface Msg {
  message_id: number;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Чат удалил бота или заблокировал — привязка больше не нужна. */
function gone(d: DB, userId: string, e: unknown): boolean {
  if (e instanceof TgError && (e.code === 403 || (e.code === 400 && /chat not found/i.test(e.message)))) {
    try {
      tgUnlink(d, userId);
    } catch {
      /* отвяжем в следующий раз */
    }
    return true;
  }
  return false;
}

/** Через час по местному времени; null — если это уже завтра. */
export function snoozeTarget(minutes: number): string | null {
  return minutes + 60 < 24 * 60 ? hm(minutes + 60) : null;
}

/**
 * Напоминание с кнопками. Повтор того же появления удаляет прошлое
 * сообщение и присылает новое — в чате висит одно, но звенит каждый раз.
 */
export async function tgReminder(
  d: DB,
  userId: string,
  m: { title: string; body: string; reminderId: string; day: string; slot: string; minutes: number },
): Promise<void> {
  if (!tgConfigured()) return;
  // Всё под try: вызывают без await (рассылка не ждёт Telegram), ошибка не должна уйти наверх.
  try {
    const link = linkOf(d, userId);
    if (!link) return;
    const old = d.prepare('select key, message_id from telegram_msgs where user_id = ? and reminder_id = ? and day = ? and slot = ?').all(userId, m.reminderId, m.day, m.slot) as { key: string; message_id: number | null }[];
    for (const o of old) {
      if (o.message_id) await call('deleteMessage', { chat_id: link.chat_id, message_id: o.message_id }).catch(() => undefined);
      d.prepare('delete from telegram_msgs where key = ?').run(o.key);
    }
    const key = randomBytes(9).toString('base64url');
    const buttons = [{ text: 'Сделано', callback_data: `d:${key}` }];
    if (snoozeTarget(m.minutes)) buttons.push({ text: 'Через час', callback_data: `s:${key}` });
    d.prepare('insert into telegram_msgs (key, user_id, chat_id, reminder_id, day, slot) values (?, ?, ?, ?, ?, ?)').run(key, userId, link.chat_id, m.reminderId, m.day, m.slot);
    const sent = await send<Msg>('sendMessage', {
      chat_id: link.chat_id,
      text: `<b>${esc(m.title)}</b>\n${esc(m.body)}`,
      parse_mode: 'HTML',
      reply_markup: { inline_keyboard: [buttons] },
    });
    d.prepare('update telegram_msgs set message_id = ? where key = ?').run(sent.message_id, key);
  } catch (e) {
    if (!gone(d, userId, e)) console.error('[lifedashboard telegram]', (e as Error).message);
  }
}

/**
 * Отметили «Сделано» в приложении — сообщение в чате тоже становится
 * «сделано», без кнопок (у всех, кому оно пришло: общее звенит каждому).
 */
export async function tgMarked(d: DB, reminderId: string, title: string, day: string, slot: string): Promise<void> {
  if (!tgConfigured()) return;
  try {
    const rows = d.prepare('select chat_id, message_id from telegram_msgs where reminder_id = ? and day = ? and slot = ? and message_id is not null').all(reminderId, day, slot) as { chat_id: string; message_id: number }[];
    for (const r of rows) {
      await call('editMessageText', { chat_id: r.chat_id, message_id: r.message_id, text: `✓ ${esc(title)} — сделано`, parse_mode: 'HTML' }).catch(() => undefined);
    }
  } catch (e) {
    console.error('[lifedashboard telegram]', (e as Error).message);
  }
}

/** Простое сообщение (итог дня и т. п.). */
export async function tgText(d: DB, userId: string, text: string): Promise<boolean> {
  if (!tgConfigured()) return false;
  try {
    const link = linkOf(d, userId);
    if (!link) return false;
    await send('sendMessage', { chat_id: link.chat_id, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    return true;
  } catch (e) {
    if (!gone(d, userId, e)) console.error('[lifedashboard telegram]', (e as Error).message);
    return false;
  }
}

export { esc as tgEscape };

// ---------------------------------------------------------------- входящие

interface Update {
  update_id: number;
  message?: { chat: { id: number; type: string }; text?: string };
  callback_query?: { id: string; data?: string; message?: { chat: { id: number }; message_id: number } };
}

const HELP_LINK = 'Чтобы подключить LifeDashboard, откройте его → Настройки → Уведомления → Telegram и нажмите «Подключить».';

async function reply(chatId: number | string, text: string): Promise<void> {
  await call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML' }).catch((e) => console.error('[lifedashboard telegram]', (e as Error).message));
}

/** Разбор одного обновления. Отдельно от опроса — чтобы проверять тестами. */
export async function handleUpdate(d: DB, u: Update, now = new Date()): Promise<void> {
  if (u.message?.text && u.message.chat.type === 'private') {
    const chatId = String(u.message.chat.id);
    const text = u.message.text.trim();
    const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text);
    if (start) {
      const code = start[1];
      const row = code
        ? (d.prepare("select user_id, tz from telegram_codes where code_hash = ? and expires_at >= datetime('now')").get(hash(code)) as { user_id: string; tz: string } | undefined)
        : undefined;
      if (!row) {
        const linked = d.prepare('select 1 from telegram_links where chat_id = ?').get(chatId);
        await reply(chatId, linked ? 'LifeDashboard уже подключён к этому чату.' : code ? `Ссылка устарела. ${HELP_LINK}` : HELP_LINK);
        return;
      }
      d.transaction(() => {
        d.prepare('delete from telegram_codes where code_hash = ?').run(hash(code!));
        d.prepare('delete from telegram_links where chat_id = ? and user_id <> ?').run(chatId, row.user_id);
        d.prepare(
          `insert into telegram_links (user_id, chat_id, tz) values (?, ?, ?)
           on conflict (user_id) do update set chat_id = excluded.chat_id, tz = excluded.tz, created_at = datetime('now')`,
        ).run(row.user_id, chatId, row.tz);
      })();
      await reply(chatId, 'Готово, LifeDashboard подключён.\nСюда будут приходить напоминания с кнопками «Сделано» и «Через час» и итог дня. Отключить — /stop или в Настройках.');
      return;
    }
    if (/^\/stop(?:@\w+)?$/.test(text)) {
      const row = d.prepare('select user_id from telegram_links where chat_id = ?').get(chatId) as { user_id: string } | undefined;
      if (row) tgUnlink(d, row.user_id);
      await reply(chatId, row ? 'Отключено. Напоминания сюда больше не придут.' : HELP_LINK);
      return;
    }
    const linked = d.prepare('select 1 from telegram_links where chat_id = ?').get(chatId);
    await reply(chatId, linked ? 'Я присылаю напоминания и итог дня. Записывать дела и траты пока можно только в самом LifeDashboard.' : HELP_LINK);
    return;
  }

  const q = u.callback_query;
  if (q?.data && q.message) {
    const [act, key] = q.data.split(':');
    const chatId = String(q.message.chat.id);
    const row = d.prepare('select m.user_id, m.reminder_id, m.day, m.slot from telegram_msgs m join telegram_links l on l.user_id = m.user_id and l.chat_id = m.chat_id where m.key = ? and m.chat_id = ?').get(key ?? '', chatId) as
      | { user_id: string; reminder_id: string; day: string; slot: string }
      | undefined;
    const cur = row ? findReminder(d, row.user_id, row.reminder_id) : null;
    if (!row || !cur) {
      await call('answerCallbackQuery', { callback_query_id: q.id, text: 'Это напоминание уже не найти.' }).catch(() => undefined);
      return;
    }
    let done: string;
    if (act === 'd') {
      markDone(d, row.user_id, cur, row.day, row.slot, true);
      done = `✓ ${esc(cur.title)} — сделано`;
    } else {
      // Пояс — как у рассылки: самое свежее устройство с push, иначе чат.
      const lp = localParts(userTz(d, row.user_id), now);
      const at = lp.day === row.day ? snoozeTarget(lp.minutes) : null;
      if (!at) {
        await call('answerCallbackQuery', { callback_query_id: q.id, text: 'Уже поздно откладывать на сегодня.' }).catch(() => undefined);
        return;
      }
      snooze(d, row.user_id, row.reminder_id, row.day, row.slot, at);
      done = `${esc(cur.title)} — отложено до ${at}`;
    }
    await call('answerCallbackQuery', { callback_query_id: q.id }).catch(() => undefined);
    await call('editMessageText', { chat_id: chatId, message_id: q.message.message_id, text: done, parse_mode: 'HTML' }).catch(() => undefined);
  }
}

/** Отложенные и отмеченные больше не нужны через пару дней. */
export function pruneTelegram(d: DB): void {
  d.prepare("delete from telegram_msgs where created_at < datetime('now', '-3 day')").run();
  d.prepare("delete from telegram_codes where expires_at < datetime('now')").run();
}

declare global {
  // eslint-disable-next-line no-var
  var __ldTelegram: boolean | undefined;
}

/** Опрос getUpdates — один раз на процесс (src/instrumentation.ts через startScheduler). */
export function startTelegram(): void {
  if (global.__ldTelegram || !tgConfigured()) return;
  global.__ldTelegram = true;
  let pause = 1_000;
  const loop = async () => {
    for (;;) {
      try {
        const d = db();
        const off = Number((d.prepare("select value from telegram_state where key = 'offset'").get() as { value: string } | undefined)?.value ?? 0);
        const updates = await call<Update[]>('getUpdates', { offset: off, timeout: POLL_S, allowed_updates: ['message', 'callback_query'] }, (POLL_S + 10) * 1000);
        for (const u of updates) {
          try {
            await handleUpdate(d, u);
          } catch (e) {
            console.error('[lifedashboard telegram] обновление не разобрано:', (e as Error).message);
          }
          d.prepare("insert into telegram_state (key, value) values ('offset', ?) on conflict (key) do update set value = excluded.value").run(String(u.update_id + 1));
        }
        pause = 1_000;
      } catch (e) {
        console.error('[lifedashboard telegram] опрос:', (e as Error).message);
        // Пока опрос стоит, «Сделано» в чате не срабатывает — ждём недолго.
        const wait = e instanceof TgError && e.code === 429 && e.retryAfter ? e.retryAfter * 1000 : pause;
        await new Promise((r) => setTimeout(r, wait));
        pause = Math.min(pause * 2, POLL_PAUSE_MAX);
      }
    }
  };
  void loop();
  console.log('[lifedashboard telegram] бот запущен');
}

