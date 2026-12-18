import type { Ctx } from '../http';
import { widgetCreate, widgetDelete, widgetStatus } from '../widget';

/**
 * Ссылка для виджетов на телефоне (сами данные — src/server/widget.ts).
 * GET /api/widget — есть ли ссылка; POST — новая (показывается один раз); DELETE — отключить.
 */
export function widget({ d, userId, method, id }: Ctx): unknown {
  if (id) return undefined;
  if (method === 'GET') return widgetStatus(d, userId);
  if (method === 'POST') return widgetCreate(d, userId);
  if (method === 'DELETE') {
    widgetDelete(d, userId);
    return { ok: true };
  }
  return undefined;
}
