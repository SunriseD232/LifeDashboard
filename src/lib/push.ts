import webpush from 'web-push';
import { readReminders, doneKeys, snoozesOn, type StoredReminder } from '../server/reminderStore';
import { minutesOf } from './dates';
import { db } from './db';
import { occurrencesOn, type Occurrence } from './occurrences';
import { readSettings } from '../server/settings';
import { aiConfigured } from '../server/ai';
import { daySummary } from '../server/summary';
import { dueDay, weekday } from './recur';
import { weekLines, weekSummary } from '../server/weekSummary';
import { pausedOn } from './vacations';
import { readVacationList } from '../server/vacationStore';
import { inQuiet, outOfQuiet, quietMissed, quietOf, reviewAt, reviewItems, type Quiet } from './quiet';
import { plural } from './dates';
import { batchMessage, pendingBatches } from '../server/familyEvents';
import { eveningText, moneyPushes, pruneMoneyPush } from '../server/moneyPush';
import { pruneTelegram, startTelegram, tgConfigured, tgEscape, tgReminder, tgText, tgTimezones } from '../server/telegram';
import { readTasks } from '../server/taskStore';
import { leftToday, timeline } from './timeline';
import { localParts } from './localTime';
import { moneyAllowed, readMoneySettings } from '../server/moneyStore';
import { userLogin } from './auth';

/**
 * Push-уведомления LifeDashboard (Web Push, без отдельного приложения).
 *
 * Телефон подписывается из браузера (Android — сразу; iPhone — только когда
 * LifeDashboard добавлен на экран «Домой», это требование Apple), подписка с
 * часовым поясом устройства лежит в своей базе (push_subscriptions). Раз в
 * 30 секунд сервер смотрит, у кого наступило время дела, и шлёт push через
 * сервис браузера (FCM, Apple, Mozilla) — с ключами VAPID из окружения.
 *
 * Время напоминаний — МЕСТНОЕ: «18:00» значит 18:00 там, где телефон. Поэтому
 * сутки и минуты считаем в поясе устройства, а не сервера.
 */

const WINDOW_MIN = 10;
/** «Повторять до «Сделано»»: не дольше стольких часов от срока — дальше тишина до итога дня. */
export const REPEAT_HOURS = 4;
/** Повтор по умолчанию, если интервал не выбран. */
export const REPEAT_EVERY = 15;
const TICK_MS = 30_000;

let configured: boolean | null = null;

function configure(): boolean {
  if (configured !== null) return configured;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) {
    console.warn('[lifedashboard push] VAPID-ключей нет — push выключен');
    configured = false;
    return false;
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'https://media-watch.ru/task', pub, priv);
  configured = true;
  return true;
}

export function vapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  url?: string;
  reminderId?: string;
  day?: string;
  slot?: string;
  /** Число на иконке приложения: сколько осталось на сегодня. */
  badge?: number;
}

/** Отправить всем устройствам пользователя. Мёртвые подписки удаляем. */
export async function sendToUser(userId: string, payload: PushPayload): Promise<number> {
  if (!configure()) return 0;
  const d = db();
  const subs = d
    .prepare('select endpoint, p256dh, auth from push_subscriptions where user_id = ?')
    .all(userId) as { endpoint: string; p256dh: string; auth: string }[];
  let delivered = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification(
          { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
          JSON.stringify(payload),
          // Дело на конкретную минуту: если телефон был офлайн дольше часа,
          // старое «пора собрать сумку» уже не нужно.
          { TTL: 3600, urgency: 'high' },
        );
        delivered++;
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // 404/410 — подписка отозвана (сняли разрешение, удалили сайт с
        // экрана «Домой», переустановили браузер). Больше не пытаемся.
        if (status === 404 || status === 410) {
          d.prepare('delete from push_subscriptions where endpoint = ?').run(s.endpoint);
        } else {
          console.error('[lifedashboard push] не отправилось:', status ?? (e as Error).message);
        }
      }
    }),
  );
  return delivered;
}

/**
 * Что отправить по этому появлению дела сейчас (minutes — местные минуты
 * суток): своё время и, если отложили, время «отложено до» — у каждого своя
 * отметка об отправке (push_sent.slot). Окно в 10 минут переживает
 * перезапуск процесса и пропущенный тик, но не шлёт «пора» спустя час.
 */
export function sendsDue(o: Occurrence, minutes: number, quiet: Quiet | null = null): { mark: string; hm: string; repeat?: number }[] {
  if (o.done) return [];
  const late = (base: number) => minutes - base;
  const inWindow = (base: number) => late(base) >= 0 && late(base) <= WINDOW_MIN;
  const out: { mark: string; hm: string; repeat?: number }[] = [];
  // Отложили на позже, ещё до срока («+1 час» в «Следующем») — по исходному времени не звеним.
  const movedLater = !!o.snoozedTo && minutesOf(o.snoozedTo) > minutesOf(o.slot);
  if (inWindow(minutesOf(o.slot)) && !movedLater) out.push({ mark: o.slot, hm: o.slot });
  if (o.snoozedTo && inWindow(minutesOf(o.snoozedTo))) out.push({ mark: `${o.slot}>${o.snoozedTo}`, hm: o.snoozedTo });
  // «Повторять» и «Будильник»: не отметили — повторяем каждые nag минут от
  // последнего срока (своего или «отложено до»), но не дольше REPEAT_HOURS.
  // Отметили «сделано» — o.done, тишина. Из окна берём только последний
  // повтор: после простоя не надо слать три подряд.
  // Срок пришёлся на тихие часы — первым было утреннее сообщение в их конце,
  // и повторы считаем от него (иначе в ту же минуту пришло бы ложное «ещё раз»).
  const base = o.snoozedTo ?? o.slot;
  if (o.reminder.alert !== 'once') {
    const every = o.reminder.nag || REPEAT_EVERY;
    // Только для уже прошедшего срока: вечерний срок в тихих часах утром ещё впереди.
    const hushed = quiet && minutesOf(base) <= minutes && inQuiet(minutesOf(base), quiet) ? minutesOf(quiet.to) : null;
    const from = hushed ?? minutesOf(base);
    const k = Math.floor((minutes - from) / every);
    if (k >= 1 && k * every <= REPEAT_HOURS * 60 && inWindow(from + k * every)) out.push({ mark: hushed === null ? `${base}+${k}` : `${base}+q${k}`, hm: base, repeat: k });
  }
  return out;
}

async function tick(): Promise<void> {
  const tg = tgConfigured();
  // Без VAPID push не уходит (sendToUser вернёт 0), но Telegram — да.
  if (!configure() && !tg) return;
  const d = db();
  const now = new Date();

  // Пояс пользователя — с самого свежего его устройства; без push — из Telegram.
  const users = new Map<string, string>(tg ? tgTimezones(d) : []);
  const seen = new Set<string>();
  for (const row of d
    .prepare('select user_id, tz from push_subscriptions order by updated_at desc')
    .all() as { user_id: string; tz: string }[]) {
    if (!seen.has(row.user_id)) {
      seen.add(row.user_id);
      users.set(row.user_id, row.tz);
    }
  }

  for (const [userId, tz] of users) {
    const lp = localParts(tz, now);
    const st = readSettings(d, userId);
    const quiet = quietOf(st.quiet_from, st.quiet_to);
    // Общее, поручённое другому, ему и звенит; не поручено никому — всем.
    const all = readReminders(d, userId).filter((r) => !r.household_id || !r.assignee_id || r.assignee_id === userId);
    // В отпуске с паузой повторяющиеся не шлём — только разовые, поставленные нарочно.
    const paused = pausedOn(readVacationList(d, userId), lp.day);
    const occ = occurrencesOn(all, lp.day, new Set(doneKeys(d, userId, lp.day)), snoozesOn(d, userId, lp.day)).filter((o) => !paused || o.reminder.rule.kind === 'once');
    const mark = (key: string, slot: string) => d.prepare('insert or ignore into push_sent (reminder_id, day, slot) values (?, ?, ?)').run(key, lp.day, slot).changes > 0;
    // В тихие часы напоминания и повторы не шлём (и не помечаем) — что
    // осталось неотмеченным, придёт одним сообщением, когда они кончатся.
    const quietNow = inQuiet(lp.minutes, quiet);
    // Сколько осталось на сегодня — как на иконке, когда приложение открыто.
    let badge: number | undefined;
    const badgeNow = () => {
      if (badge === undefined) {
        const { tasks } = readTasks(d, userId, lp.day);
        badge = leftToday(timeline(tasks, all, lp.day, new Set(doneKeys(d, userId, lp.day)), snoozesOn(d, userId, lp.day)));
      }
      return badge;
    };

    for (const o of quietNow ? [] : occ) {
      for (const s of sendsDue(o, lp.minutes, quiet)) {
        // Сначала помечаем, потом шлём: два тика подряд не отправят дважды.
        // Общее звенит у каждого — и отметка об отправке у каждого своя.
        const sentKey = o.reminder.household_id ? `${o.reminder.id}:${userId}` : o.reminder.id;
        const fresh = d
          .prepare('insert or ignore into push_sent (reminder_id, day, slot) values (?, ?, ?)')
          .run(sentKey, lp.day, s.mark);
        if (fresh.changes === 0) continue;
        const r = o.reminder as StoredReminder;
        // «После выполнения» и срок уже прошёл — висит с прошлых дней.
        const overdue = r.rule.kind === 'after' && lp.day > dueDay(r.rule, r.last_done);
        const lead = s.repeat ? `${s.hm} · не отмечено, напоминаю ещё раз` : s.hm !== o.slot ? `${s.hm} · отложено` : overdue ? `${o.slot} · давно пора` : `${o.slot}`;
        const body = r.checklist_title ? `${lead} · чек-лист «${r.checklist_title}»` : `${lead} — пора`;
        await sendToUser(userId, {
          title: r.title,
          body,
          badge: badgeNow(),
          tag: `${r.id}:${lp.day}:${o.slot}`,
          // Нажатие откроет это напоминание крупно — с кнопкой «Сделано»
          // (на iPhone кнопок в самом уведомлении нет).
          url: `/task/tasks?focus=${encodeURIComponent(r.id)}&slot=${encodeURIComponent(o.slot)}`,
          reminderId: r.id,
          day: lp.day,
          slot: o.slot,
        });
        // Telegram — не ждём: зависший прокси не должен задерживать push остальным.
        if (tg) void tgReminder(d, userId, { title: r.title, body, reminderId: r.id, day: lp.day, slot: o.slot, minutes: lp.minutes });
      }
    }

    // Конец тихих часов: одно сообщение о том, что пришлось на ночь.
    if (quiet) {
      const late = lp.minutes - minutesOf(quiet.to);
      const missed = quietMissed(occ, quiet);
      if (late >= 0 && late <= WINDOW_MIN && missed.length && mark(`quiet:${userId}`, 'morning')) {
        const title = missed.length === 1 ? missed[0].reminder.title : `Не отмечено: ${plural(missed.length, 'напоминание', 'напоминания', 'напоминаний')}`;
        const body = missed.length === 1 ? `${missed[0].slot} — было в тихие часы` : missed.map((o) => o.reminder.title).slice(0, 5).join(', ');
        await sendToUser(userId, { title, body, tag: `quiet:${lp.day}`, url: '/task/tasks' });
        if (tg) void tgText(d, userId, `<b>${tgEscape(title)}</b>\n${tgEscape(body)}`);
      }
    }

    // Утренняя сводка от ИИ — в выбранное время, раз в день.
    // Сводка и «Деньги» уходят только push — без устройств не тратим на них ИИ.
    if (st.summary_time && aiConfigured() && seen.has(userId)) {
      const late = lp.minutes - minutesOf(outOfQuiet(st.summary_time, quiet));
      if (late >= 0 && late <= WINDOW_MIN) {
        const fresh = d.prepare('insert or ignore into push_sent (reminder_id, day, slot) values (?, ?, ?)').run(`summary:${userId}`, lp.day, 'summary');
        if (fresh.changes) {
          try {
            const text = await daySummary(d, userId, lp.day);
            await sendToUser(userId, { title: 'Сводка дня', body: text.slice(0, 400), tag: `summary:${lp.day}`, url: '/task' });
          } catch (e) {
            console.error('[lifedashboard push] сводка не получилась:', (e as Error).message);
          }
        }
      }
    }

    // Итоги недели — в воскресенье в 19:00; если это тихие часы — за час до их начала
    // (не утром: неделя ещё не кончилась, а в понедельник уже не воскресенье).
    // Только тем, кто включил «Итог дня вечером», — отдельной настройки не заводим.
    if (weekday(lp.day) === 0 && st.review_time && !quietNow) {
      const at = inQuiet(19 * 60, quiet) && quiet ? Math.max(12 * 60, minutesOf(quiet.from) - 60) : 19 * 60;
      const late = lp.minutes - at;
      if (late >= 0 && late <= WINDOW_MIN && mark(`week:${userId}`, 'week')) {
        try {
          const lines = weekLines(weekSummary(d, userId, lp.day));
          if (lines.length) {
            await sendToUser(userId, { title: 'Итоги недели', body: lines.slice(0, 3).join(' '), tag: `week:${lp.day}`, url: '/task/week' });
            if (tg) void tgText(d, userId, [`<b>Итоги недели</b>`, ...lines.map(tgEscape), 'https://media-watch.ru/task/week'].join('\n'));
          }
        } catch (e) {
          console.error('[lifedashboard push] итоги недели:', (e as Error).message);
        }
      }
    }

    // Итог дня: что не сделано — открыть экран и перенести на завтра.
    if (st.review_time && !paused) {
      const late = lp.minutes - minutesOf(reviewAt(st.review_time, quiet));
      if (late >= 0 && late <= WINDOW_MIN) {
        if (tg && mark(`tgreview:${userId}`, 'review')) void tgText(d, userId, dayReport(d, userId, lp.day, occ));
        const n = reviewItems(occ).length;
        if (n > 0 && mark(`review:${userId}`, 'review')) {
          await sendToUser(userId, {
            title: 'Итог дня',
            body: `Не сделано: ${plural(n, 'задача', 'задачи', 'задач')}. Перенести на завтра?`,
            tag: `review:${lp.day}`,
            url: '/task/review',
          });
        }
      }
    }
  }

  // «Деньги»: бюджет почти кончился и вечерний итог трат.
  for (const [userId, tz] of users) {
    if (!seen.has(userId)) continue;
    try {
      const lp = localParts(tz, now);
      const st = readSettings(d, userId);
      for (const m of moneyPushes(d, userId, lp.day, lp.minutes, inQuiet(lp.minutes, quietOf(st.quiet_from, st.quiet_to)))) await sendToUser(userId, m);
    } catch (e) {
      console.error('[lifedashboard push] «Деньги» не отправились:', (e as Error).message);
    }
  }
  pruneMoneyPush(d);
  if (tg) pruneTelegram(d);

  await sendFamilyEvents(users, now);

  d.prepare("delete from push_sent where day < date('now', '-3 day')").run();
  d.prepare("delete from reminder_snooze where day < date('now', '-3 day')").run();
}

/** Итог дня для Telegram: что сделано, что нет, траты (если включены «Деньги»). */
export function dayReport(d: ReturnType<typeof db>, userId: string, day: string, occ: Occurrence[]): string {
  const done = occ.filter((o) => o.done).length;
  const left = reviewItems(occ);
  const lines = [`<b>Итог дня</b>`, occ.length ? `Напоминания: сделано ${done} из ${occ.length}.` : 'Напоминаний на сегодня не было.'];
  if (left.length) {
    lines.push('Не сделано:');
    for (const o of left.slice(0, 8)) lines.push(`· ${tgEscape(o.reminder.title)} (${o.slot})`);
    if (left.length > 8) lines.push(`· и ещё ${left.length - 8}`);
    lines.push('Перенести на завтра: https://media-watch.ru/task/review');
  }
  try {
    if (moneyAllowed(userId, userLogin(userId)) && readMoneySettings(d, userId)) lines.push(tgEscape(eveningText(d, userId, day).body));
  } catch (e) {
    console.error('[lifedashboard telegram] траты для итога:', (e as Error).message);
  }
  return lines.join('\n');
}

/**
 * События семьи (src/server/familyEvents.ts): пачкой на человека и вид.
 * В тихие часы ждут их конца; без устройств — просто выбрасываем.
 */
async function sendFamilyEvents(users: Map<string, string>, now: Date): Promise<void> {
  const d = db();
  for (const b of pendingBatches(d)) {
    const tz = users.get(b.userId);
    if (tz) {
      const st = readSettings(d, b.userId);
      if (inQuiet(localParts(tz, now).minutes, quietOf(st.quiet_from, st.quiet_to))) continue;
      const m = batchMessage(b);
      await sendToUser(b.userId, { ...m, tag: `family:${b.kind}`, url: b.url ?? '/task' });
    }
    d.prepare(`delete from family_events where id in (${b.ids.map(() => '?').join(',')})`).run(...b.ids);
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __ldPushTimer: ReturnType<typeof setInterval> | undefined;
}

/** Запуск рассылки — один раз на процесс (src/instrumentation.ts). */
export function startScheduler(): void {
  if (global.__ldPushTimer) return;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } catch (e) {
      console.error('[lifedashboard push] рассылка упала:', e);
    } finally {
      running = false;
    }
  };
  global.__ldPushTimer = setInterval(run, TICK_MS);
  startTelegram();
  setTimeout(run, 5_000);
  console.log('[lifedashboard push] рассылка запущена');
}
