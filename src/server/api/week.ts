import { DAY_RE, HttpError, type Ctx } from '../http';
import { weekSummary } from '../weekSummary';

/** Итоги недели: GET /api/week?day=ГГГГ-ММ-ДД (неделя Пн–Вс, в которую попадает день). */
export function week({ d, userId, method, req }: Ctx): unknown {
  if (method !== 'GET') return undefined;
  const day = req.nextUrl.searchParams.get('day') ?? '';
  if (!DAY_RE.test(day)) throw new HttpError(400, 'Неверная дата.');
  return weekSummary(d, userId, day);
}
