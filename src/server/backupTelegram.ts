import type Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { backupDir } from '@/lib/backup';
import { isPlainFile } from '@/lib/dbKey';
import { tgConfigured, tgSendDocument } from './telegram';

/**
 * Ночная копия базы — ещё и в Telegram владельцу: если сервер пропадёт целиком,
 * копия останется в чате. Чат — LD_BACKUP_TG_CHAT в .env (без него ничего не
 * шлём). Файл — тот же daily-ГГГГ-ММ-ДД.db, сжатый gzip; он зашифрован ключом
 * LD_DATA_KEY, сам ключ сюда не попадает никогда. Отправленный день помнит
 * telegram_state, так что сеть упала — повторим на следующем часовом проходе.
 */

type DB = Database.Database;

const STATE_KEY = 'backup_sent';
/** Лимит Telegram для файлов от бота — 50 МБ; держим запас. */
const MAX_BYTES = 45 * 1024 * 1024;

export function backupChat(): string | null {
  const v = process.env.LD_BACKUP_TG_CHAT?.trim();
  return v && /^-?\d{5,20}$/.test(v) ? v : null;
}

const fmtDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/**
 * Отправить последнюю ночную копию, если её ещё не отправляли. Возвращает
 * отправленный день или null (нечего, уже, не настроено).
 */
export async function sendBackupToTelegram(d: DB, dir = backupDir(), send = tgSendDocument): Promise<string | null> {
  const chat = backupChat();
  if (!chat || !tgConfigured()) return null;
  let files: string[];
  try {
    files = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const last = files.filter((f) => /^daily-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().pop();
  if (!last) return null;
  const day = last.slice(6, 16);
  const sent = (d.prepare('select value from telegram_state where key = ?').get(STATE_KEY) as { value: string } | undefined)?.value;
  if (sent && sent >= day) return null;

  const mark = () => d.prepare('insert into telegram_state (key, value) values (?, ?) on conflict (key) do update set value = excluded.value').run(STATE_KEY, day);
  // Открытую (незашифрованную) базу в чужой мессенджер не отдаём никогда.
  if (isPlainFile(path.join(dir, last))) {
    console.error(`[lifedashboard backup] копия ${last} не зашифрована (нет LD_DATA_KEY) — в Telegram не отправляю`);
    mark();
    return null;
  }
  const gz = gzipSync(fs.readFileSync(path.join(dir, last)));
  if (gz.length > MAX_BYTES) {
    console.error(`[lifedashboard backup] копия ${last} больше лимита Telegram (${Math.round(gz.length / 1048576)} МБ) — не отправляю`);
    mark();
    return null;
  }
  await send(
    chat,
    `lifedashboard-${day}.db.gz`,
    gz,
    `Копия LifeDashboard за ${fmtDay(day)}. Зашифрована ключом LD_DATA_KEY с сервера — без него не открыть.`,
  );
  mark();
  return day;
}

declare global {
  // eslint-disable-next-line no-var
  var __ldBackupTgTimer: ReturnType<typeof setInterval> | undefined;
}

/** Раз в час: есть свежая ночная копия, а в чат её ещё не слали — шлём (src/instrumentation.ts). */
export function startBackupTelegram(getDb: () => DB): void {
  if (global.__ldBackupTgTimer || !backupChat()) return;
  const run = async () => {
    try {
      const day = await sendBackupToTelegram(getDb());
      if (day) console.log('[lifedashboard backup] копия за', day, 'отправлена в Telegram');
    } catch (e) {
      console.error('[lifedashboard backup] в Telegram не ушла:', (e as Error).message);
    }
  };
  global.__ldBackupTgTimer = setInterval(run, 60 * 60_000);
  // Через 3 минуты после старта: ночная копия к этому времени уже снята (её таймер — через минуту).
  setTimeout(run, 3 * 60_000);
}
