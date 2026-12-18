import type { Ctx } from '../http';
import { shortcutCreate, shortcutDelete, shortcutStatus } from '../shortcut';

/**
 * Ключ для Siri и «Команд» (сами записи — src/server/shortcut.ts).
 * GET /api/shortcuts — есть ли ключ; POST — новый (показывается один раз); DELETE — отключить.
 */
export function shortcuts({ d, userId, method, id }: Ctx): unknown {
  if (id) return undefined;
  if (method === 'GET') return shortcutStatus(d, userId);
  if (method === 'POST') return shortcutCreate(d, userId);
  if (method === 'DELETE') {
    shortcutDelete(d, userId);
    return { ok: true };
  }
  return undefined;
}
