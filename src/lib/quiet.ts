import { minutesOf } from './dates';
import { hm } from './localTime';
import type { Occurrence } from './occurrences';

/**
 * Тихие часы и вечерний итог — чистые функции для рассылки (src/lib/push.ts)
 * и экрана «Итог дня».
 *
 * Тихие часы могут переходить через полночь (23:00–07:00) или нет (13:00–15:00).
 * Ночью push не шлём; что пришлось на тихие часы и не отмечено — одним
 * сообщением, когда они кончатся.
 */

export interface Quiet {
  from: string;
  to: string;
}

export function quietOf(from: string | null, to: string | null): Quiet | null {
  return from && to && from !== to ? { from, to } : null;
}

export function inQuiet(minutes: number, q: Quiet | null): boolean {
  if (!q) return false;
  const f = minutesOf(q.from);
  const t = minutesOf(q.to);
  return f < t ? minutes >= f && minutes < t : minutes >= f || minutes < t;
}

/** Время push с учётом тихих часов: попало в них — переносим на их конец. */
export function outOfQuiet(hm: string, q: Quiet | null): string {
  return inQuiet(minutesOf(hm), q) ? q!.to : hm;
}

/** За сколько минут до тихих часов приходит итог дня, если его время попало в них. */
export const REVIEW_LEAD_MIN = 15;

/**
 * Когда слать итог дня. Попал в тихие часы — не на их конец, как остальное
 * (утром это уже другой день и итог вышел бы про пустой день), а перед их
 * началом: 23:59 при тихих 23:00–07:00 → 22:45. Не раньше полудня.
 */
export function reviewAt(time: string, q: Quiet | null): string {
  if (!q || !inQuiet(minutesOf(time), q)) return time;
  const before = Math.max(12 * 60, minutesOf(q.from) - REVIEW_LEAD_MIN);
  // Тихие часы днём (10:00–14:00) — «перед ними» уже до полудня; тогда в их конце.
  return inQuiet(before, q) ? q.to : hm(before);
}

/**
 * Что пришлось на сегодняшние тихие часы и так и не отмечено — для одного
 * утреннего сообщения. Поздний вечер (после начала тихих часов) — это уже
 * «сегодня ночью», он ещё не наступил, его не берём.
 */
export function quietMissed(occ: Occurrence[], q: Quiet | null): Occurrence[] {
  if (!q) return [];
  const to = minutesOf(q.to);
  return occ.filter((o) => {
    if (o.done) return false;
    const m = minutesOf(o.snoozedTo ?? o.slot);
    return inQuiet(m, q) && m < to;
  });
}

/** Итог дня: неотмеченные напоминания дня. */
export function reviewItems(occ: Occurrence[]): Occurrence[] {
  return occ.filter((o) => !o.done);
}
