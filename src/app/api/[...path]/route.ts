import { NextResponse, type NextRequest } from 'next/server';
import { currentUserId } from '@/lib/auth';
import { db } from '@/lib/db';
import { ai } from '@/server/api/ai';
import { auth } from '@/server/api/auth';
import { checklists } from '@/server/api/checklists';
import { holidays } from '@/server/api/holidays';
import { household } from '@/server/api/household';
import { notes } from '@/server/api/notes';
import { items } from '@/server/api/items';
import { kitchen } from '@/server/api/kitchen';
import { money } from '@/server/api/money';
import { push } from '@/server/api/push';
import { reminders } from '@/server/api/reminders';
import { search } from '@/server/api/search';
import { support } from '@/server/api/support';
import { settings } from '@/server/api/settings';
import { state } from '@/server/api/state';
import { tags } from '@/server/api/tags';
import { tasks } from '@/server/api/tasks';
import { vacations } from '@/server/api/vacations';
import { weather } from '@/server/api/weather';
import { workoutExercises, workouts, workoutSets, workoutTemplates } from '@/server/api/workouts';
import { calendarFeed } from '@/server/calendar';
import { findChecklist, readItems } from '@/server/checklistStore';
import { checklistXlsx, groupForXlsx, xlsxFileName } from '@/lib/xlsx';
import { HttpError, type Ctx } from '@/server/http';
import { readSmsBody, smsIncoming } from '@/server/moneySms';
import { hub } from '@/server/api/hub';
import { widget } from '@/server/api/widget';
import { shortcuts } from '@/server/api/shortcuts';
import { shortcutIncoming } from '@/server/shortcut';
import { focus, focusQuestions, focusSessions, focusTopics } from '@/server/api/focus';
import { widgetFeed } from '@/server/widget';
import { notify } from '@/server/api/notify';
import { week } from '@/server/api/week';
import { alarmFeed } from '@/server/alarms';

/**
 * API LifeDashboard — одна точка входа на все маршруты /task/api/…: здесь
 * вход и выход, проверка сессии и разбор тела, а сами разделы — в
 * src/server/api/<раздел>.ts. Каждый запрос к базе там ограничен user_id —
 * чужие строки не найти даже по известному id.
 */

export const dynamic = 'force-dynamic';

const ROUTES: Record<string, (ctx: Ctx) => unknown | Promise<unknown>> = {
  state,
  checklists,
  items,
  reminders,
  push,
  notify,
  week,
  tasks,
  tags,
  household,
  settings,
  weather,
  notes,
  search,
  kitchen,
  money,
  hub,
  ai,
  support,
  workouts,
  vacations,
  holidays,
  widget,
  shortcuts,
  focus,
  'focus-topics': focusTopics,
  'focus-sessions': (c) => focusSessions(c),
  'focus-questions': (c) => focusQuestions(c),
  'workout-exercises': workoutExercises,
  'workout-sets': workoutSets,
  'workout-templates': workoutTemplates,
};

async function handle(req: NextRequest, path: string[]) {
  const method = req.method;
  const body = method === 'GET' || method === 'DELETE' ? {} : await req.json().catch(() => ({}));
  const [res, id, action] = path;

  // ---- вход, регистрация, сброс пароля — до проверки сессии ----
  if (res === 'auth') {
    const r = await auth(db(), req, body, id, action);
    if (r === undefined) throw new HttpError(404, 'Нет такого действия.');
    return r;
  }

  const userId = await currentUserId();
  if (!userId) throw new HttpError(401, 'Войдите, чтобы открыть LifeDashboard.');

  const route = ROUTES[res];
  const result = route ? await route({ req, method, body, userId, d: db(), id, action }) : undefined;
  if (result === undefined) throw new HttpError(404, 'Нет такого действия.');
  return result;
}
async function route(req: NextRequest, { params }: { params: { path: string[] } }) {
  // Календарь по подписке — без входа, по секрету в ссылке (src/server/calendar.ts).
  const [res, file] = params.path ?? [];
  if (res === 'calendar' && req.method === 'GET' && file) {
    const ics = calendarFeed(db(), file.replace(/\.ics$/, ''));
    if (!ics) return new NextResponse('Not found', { status: 404 });
    return new NextResponse(ics, {
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="lifedashboard.ics"', 'Cache-Control': 'private, max-age=300' },
    });
  }
  try {
    // SMS и уведомления банка от «Команд» iOS и MacroDroid — без входа, по ключу в заголовке (src/server/moneySms.ts).
    if (res === 'money-sms' && req.method === 'POST') {
      const body = readSmsBody(await req.text().catch(() => ''));
      return NextResponse.json(smsIncoming(db(), req.headers.get('authorization'), body));
    }
    // Будильники для «Команд» iOS — без входа, по ключу в заголовке (src/server/alarms.ts).
    if (res === 'alarms' && req.method === 'GET') {
      return NextResponse.json(alarmFeed(db(), req.headers.get('authorization')), { headers: { 'Cache-Control': 'no-store' } });
    }
    // Siri и «Команды» iOS — без входа, по ключу в заголовке; ответ — строка для «Показать результат» (src/server/shortcut.ts).
    if (res === 'shortcut' && req.method === 'POST') {
      const raw = await req.text().catch(() => '');
      let body: Record<string, unknown>;
      try {
        const j = JSON.parse(raw) as unknown;
        body = j && typeof j === 'object' ? (j as Record<string, unknown>) : { text: j == null ? '' : String(j) };
      } catch {
        // «Текст запроса — Форма» или просто текст — это и есть фраза.
        const form = /application\/x-www-form-urlencoded/.test(req.headers.get('content-type') ?? '') ? new URLSearchParams(raw) : null;
        body = form ? Object.fromEntries(form) : { text: raw };
      }
      if (typeof body.text === 'number') body.text = String(body.text);
      const plain = (t: string, status = 200) => new NextResponse(t, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
      try {
        return plain(await shortcutIncoming(db(), req, req.headers.get('authorization'), body));
      } catch (e) {
        if (e instanceof HttpError) return plain(e.message, e.status);
        const name = (e as Error)?.name;
        if (name === 'TimeoutError' || name === 'AbortError') return plain('ИИ не ответил вовремя. Попробуйте ещё раз.', 504);
        throw e;
      }
    }
    // Виджеты на телефоне — без входа, по секрету в ссылке, только чтение (src/server/widget.ts).
    if (res === 'widget-feed' && req.method === 'GET' && file) {
      const feed = widgetFeed(db(), file);
      if (!feed) return NextResponse.json({ error: 'Ссылка не подходит — создайте новую в Настройках.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
      return NextResponse.json(feed, { headers: { 'Cache-Control': 'no-store' } });
    }
    // Чек-лист в .xlsx — файлом с сервера: blob-ссылки часть браузеров
    // (установленное приложение, Safari) открывает как страницу, а не скачивает.
    const [, cid, action] = params.path ?? [];
    if (res === 'checklists' && action === 'xlsx' && req.method === 'GET') {
      const userId = await currentUserId();
      if (!userId) throw new HttpError(401, 'Войдите, чтобы открыть LifeDashboard.');
      const d = db();
      const list = findChecklist(d, userId, cid);
      if (!list) throw new HttpError(404, 'Чек-лист не найден.');
      const { title } = d.prepare('select title from checklists where id = ?').get(list.id) as { title: string };
      const bytes = checklistXlsx(title, groupForXlsx(readItems(d, userId).filter((i) => i.checklist_id === list.id)));
      const name = xlsxFileName(title);
      return new NextResponse(bytes.buffer as ArrayBuffer, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          // ASCII-запасное имя для старых браузеров, настоящее — в filename*.
          'Content-Disposition': `attachment; filename="checklist.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
          'Cache-Control': 'no-store',
        },
      });
    }
    return NextResponse.json(await handle(req, params.path ?? []));
  } catch (e) {
    if (e instanceof HttpError) return NextResponse.json({ error: e.message }, { status: e.status });
    // В логе — когда и какой запрос: иначе не понять, что упало.
    const where = `${new Date().toISOString()} ${req.method} /${(params.path ?? []).join('/')}`;
    // Внешний сервис (погода, ИИ, страница по ссылке) не ответил вовремя — это не наша ошибка.
    const name = (e as Error)?.name;
    if (name === 'TimeoutError' || name === 'AbortError') {
      console.warn('[lifedashboard api] таймаут внешнего сервиса:', where);
      return NextResponse.json({ error: 'Сервис не ответил вовремя. Попробуйте ещё раз чуть позже.' }, { status: 504 });
    }
    console.error('[lifedashboard api]', where, e);
    return NextResponse.json({ error: 'Что-то пошло не так. Попробуйте ещё раз.' }, { status: 500 });
  }
}

export { route as GET, route as POST, route as PATCH, route as PUT, route as DELETE };
