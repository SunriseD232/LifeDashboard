import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/db', () => ({ db: () => { throw new Error('нет базы в тесте'); } }));
const { migrate } = await import('@/lib/migrations');
const { sendBackupToTelegram } = await import('../backupTelegram');

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ld-bk-'));
  process.env.TELEGRAM_BOT_TOKEN = 'test';
  process.env.LD_BACKUP_TG_CHAT = '795925630';
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.LD_BACKUP_TG_CHAT;
});

function setup() {
  const d = new Database(':memory:');
  migrate(d);
  return d;
}

describe('ночная копия в Telegram', () => {
  it('шлёт последнюю копию один раз, сжатой; новая копия — снова', async () => {
    const d = setup();
    fs.writeFileSync(path.join(dir, 'daily-2026-12-17.db'), 'old');
    fs.writeFileSync(path.join(dir, 'daily-2026-12-18.db'), 'fresh copy');
    fs.writeFileSync(path.join(dir, 'pre-migrate-v28-x.db'), 'skip');
    const sent: { chat: string; name: string; body: string; caption: string }[] = [];
    const send = async (chat: string, name: string, bytes: Uint8Array, caption: string) => {
      sent.push({ chat, name, body: gunzipSync(bytes).toString(), caption });
    };
    expect(await sendBackupToTelegram(d, dir, send)).toBe('2026-12-18');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ chat: '795925630', name: 'lifedashboard-2026-12-18.db.gz', body: 'fresh copy' });
    expect(sent[0].caption).toContain('18 декабря 2026');
    expect(await sendBackupToTelegram(d, dir, send)).toBeNull();
    fs.writeFileSync(path.join(dir, 'daily-2026-12-19.db'), 'next');
    expect(await sendBackupToTelegram(d, dir, send)).toBe('2026-12-19');
    expect(sent.map((s) => s.body)).toEqual(['fresh copy', 'next']);
  });

  it('сеть упала — день не помечен, следующий проход повторит', async () => {
    const d = setup();
    fs.writeFileSync(path.join(dir, 'daily-2026-12-18.db'), 'x');
    await expect(sendBackupToTelegram(d, dir, async () => { throw new Error('сеть'); })).rejects.toThrow('сеть');
    const ok = vi.fn(async () => {});
    expect(await sendBackupToTelegram(d, dir, ok)).toBe('2026-12-18');
    expect(ok).toHaveBeenCalledOnce();
  });

  it('незашифрованную базу не шлёт', async () => {
    const d = setup();
    fs.writeFileSync(path.join(dir, 'daily-2026-12-18.db'), 'SQLite format 3\0rest');
    const send = vi.fn(async () => {});
    expect(await sendBackupToTelegram(d, dir, send)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('без чата или без бота — ничего не шлёт', async () => {
    const d = setup();
    fs.writeFileSync(path.join(dir, 'daily-2026-12-18.db'), 'x');
    const send = vi.fn(async () => {});
    delete process.env.LD_BACKUP_TG_CHAT;
    expect(await sendBackupToTelegram(d, dir, send)).toBeNull();
    process.env.LD_BACKUP_TG_CHAT = 'abc';
    expect(await sendBackupToTelegram(d, dir, send)).toBeNull();
    process.env.LD_BACKUP_TG_CHAT = '795925630';
    delete process.env.TELEGRAM_BOT_TOKEN;
    expect(await sendBackupToTelegram(d, dir, send)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});
