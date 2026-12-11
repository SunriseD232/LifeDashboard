/**
 * Местное время в поясе человека — для рассылок с сервера (push, Telegram,
 * будильники «Команд»): «18:00» значит 18:00 там, где он, а не на сервере.
 */

export const FALLBACK_TZ = 'Europe/Moscow';

/** Местные дата 'ГГГГ-ММ-ДД' и минуты суток в поясе tz. */
export function localParts(tz: string, now: Date): { day: string; minutes: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(now);
  } catch {
    return tz === FALLBACK_TZ ? { day: now.toISOString().slice(0, 10), minutes: now.getUTCHours() * 60 + now.getUTCMinutes() } : localParts(FALLBACK_TZ, now);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return {
    day: `${get('year')}-${get('month')}-${get('day')}`,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
  };
}

export const hm = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Пояс годится для Intl — иначе запасной. */
export function validTz(v: unknown): string {
  if (typeof v !== 'string' || v.length > 64) return FALLBACK_TZ;
  try {
    new Intl.DateTimeFormat('ru', { timeZone: v });
    return v;
  } catch {
    return FALLBACK_TZ;
  }
}
