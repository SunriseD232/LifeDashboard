import { alarmCreate, alarmDelete, alarmStatus, upcomingAlarms } from '../alarms';
import { HttpError, type Ctx } from '../http';
import { tgLinkUrl, tgStatus, tgUnlink } from '../telegram';

/**
 * Каналы уведомлений помимо push: Telegram и будильники «Команд» iOS.
 * GET /api/notify; POST|DELETE /api/notify/telegram; POST|DELETE /api/notify/alarms.
 */
export async function notify({ d, userId, method, body, id }: Ctx): Promise<unknown> {
  if (method === 'GET' && !id) {
    return { telegram: tgStatus(d, userId), alarms: { ...alarmStatus(d, userId), upcoming: upcomingAlarms(d, userId, new Date(), false) } };
  }
  if (id === 'telegram' && method === 'POST') {
    if (!tgStatus(d, userId).configured) throw new HttpError(409, 'Telegram-бот на сервере не настроен.');
    try {
      return await tgLinkUrl(d, userId, body.tz);
    } catch (e) {
      console.error('[lifedashboard telegram] ссылка:', (e as Error).message);
      throw new HttpError(502, 'Telegram сейчас не отвечает — попробуйте через минуту.');
    }
  }
  if (id === 'telegram' && method === 'DELETE') {
    tgUnlink(d, userId);
    return { ok: true };
  }
  if (id === 'alarms' && method === 'POST') return alarmCreate(d, userId);
  if (id === 'alarms' && method === 'DELETE') {
    alarmDelete(d, userId);
    return { ok: true };
  }
  return undefined;
}
