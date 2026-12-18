'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { agendaFor } from '@/lib/agenda';
import { api } from '@/lib/api';
import { localDay, minutesOf } from '@/lib/dates';
import { occurrenceKey, occurrencesOn, type Occurrence } from '@/lib/occurrences';
import { addDays, describe, dueDay } from '@/lib/recur';
import { TASKS_TABS } from '@/lib/superapp';
import SectionTabs from './SectionTabs';
import { isMine, knownTags, shortDate, type Task } from '@/lib/tasks';
import { leftToday, sortTasks, taskPlace, timeline, type Group, type Row } from '@/lib/timeline';
import { vacationOn } from '@/lib/vacations';
import type { Priority, Reminder } from '@/lib/types';
import { useApp } from './AppShell';
import Confirm from './Confirm';
import Empty from './Empty';
import { Icon } from './icons';
import { dayHead, HolidayNote, WeekStrip } from './MiniCalendar';
import { Fab, Sheet, useIsPhone } from './Phone';
import { parseQuickTask } from '@/lib/quickTask';
import { useReminderActions } from './reminderActions';
import { haptic, leave, useDayClosed } from '@/lib/motion';
import Swipe from './Swipe';
import TaskDialog, { PriorityFlag, type DialogTarget } from './TaskDialog';

// ---------------------------------------------------------------- действия

/** Отметить / снять отметку у задачи без напоминания. */
export function useTaskActions() {
  const { mutate, now, toast } = useApp();
  const today = localDay(now);

  const complete = (t: Task) => {
    // Короткий отклик пальцу (Android; iPhone вибрацию сайтам не даёт).
    navigator.vibrate?.(12);
    mutate(
      (d) => ({ ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, done_at: today } : x)), tasksDoneToday: [...d.tasksDoneToday.filter((x) => x !== t.id), t.id] }),
      () => api(`tasks/${t.id}/done`, 'POST', { day: today }),
    );
    toast(`Сделано: «${t.title}»`, () => undo(t));
  };

  function undo(t: Task) {
    mutate(
      (d) => ({ ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, done_at: null } : x)), tasksDoneToday: d.tasksDoneToday.filter((x) => x !== t.id) }),
      () => api(`tasks/${t.id}/undo`, 'POST', { day: today }),
    );
  }

  const remove = (t: Task) => {
    mutate(
      (d) => ({ ...d, tasks: d.tasks.filter((x) => x.id !== t.id) }),
      () => api(`tasks/${t.id}`, 'DELETE'),
    );
    toast(`Удалено: «${t.title}»`);
  };

  /** Куда положить дело: в план на сегодня, во «Входящие» или в «Когда-нибудь». */
  const place = (t: Task, to: 'plan' | 'inbox' | 'someday', quiet = false) => {
    const was = { plan: t.plan, someday: t.someday };
    // В план — только план (не сделали за день — вернётся, где лежало).
    const patch = to === 'plan' ? { plan: today, someday: t.someday } : to === 'someday' ? { plan: null, someday: true } : { plan: null, someday: false };
    const apply = (p: { plan: string | null; someday: boolean }) =>
      mutate(
        (d) => ({ ...d, tasks: d.tasks.map((x) => (x.id === t.id ? { ...x, ...p } : x)) }),
        () => api(`tasks/${t.id}`, 'PATCH', p),
      );
    apply(patch);
    if (!quiet) toast(to === 'plan' ? `В плане на сегодня: «${t.title}»` : to === 'someday' ? `В «Когда-нибудь»: «${t.title}»` : `Во «Входящих»: «${t.title}»`, () => apply(was));
  };

  return { complete, undo, remove, place, today };
}

/**
 * Перенос напоминаний по дням. Напоминание «без даты» становится делом во
 * «Входящих» — через сервер, с тем же id и историей отметок (раньше
 * пересоздавалось и теряло историю).
 */
export function useDateMoves() {
  const { mutate, reload, now, toast } = useApp();
  const today = localDay(now);
  const tomorrow = addDays(today, 1);
  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message);
    }
    await reload();
  };

  /** Разовую — на завтра (время то же). */
  const remTomorrow = (r: Reminder) => {
    const was = r.rule;
    mutate(
      (d) => ({ ...d, reminders: d.reminders.map((x) => (x.id === r.id ? { ...x, rule: { kind: 'once', date: tomorrow } } : x)) }),
      () => api(`reminders/${r.id}`, 'PATCH', { rule: { kind: 'once', date: tomorrow } }),
    );
    toast(`«${r.title}» — на завтра`, () =>
      mutate(
        (d) => ({ ...d, reminders: d.reminders.map((x) => (x.id === r.id ? { ...x, rule: was } : x)) }),
        () => api(`reminders/${r.id}`, 'PATCH', { rule: was }),
      ),
    );
  };

  /**
   * Просроченные разовые — все разом на сегодня (время то же). Можно в любой
   * момент из «Дел», не только из вечернего итога.
   */
  const remsToday = (rs: Reminder[]) => {
    const was = new Map(rs.map((r) => [r.id, r.rule]));
    const move = (rule: (id: string) => Reminder['rule']) =>
      mutate(
        (d) => ({ ...d, reminders: d.reminders.map((x) => (was.has(x.id) ? { ...x, rule: rule(x.id) } : x)) }),
        () => Promise.all(rs.map((r) => api(`reminders/${r.id}`, 'PATCH', { rule: rule(r.id) }))),
      );
    move(() => ({ kind: 'once', date: today }));
    toast(`На сегодня: ${rs.length}`, () => move((id) => was.get(id)!));
  };

  /** Не напоминать, а просто сделать: напоминание → дело во «Входящих». */
  const remUndate = (r: Reminder) => {
    mutate(
      (d) => ({ ...d, reminders: d.reminders.filter((x) => x.id !== r.id) }),
      () =>
        run(async () => {
          await api(`reminders/${r.id}/to-task`, 'POST', {});
          toast(`«${r.title}» — теперь дело, во «Входящих»`, () => run(() => api(`tasks/${r.id}/to-reminder`, 'POST', { times: r.times, rule: r.rule, alert: r.alert, nag: r.nag })));
        }),
    );
  };

  return { remTomorrow, remsToday, remUndate, tomorrow };
}

// ---------------------------------------------------------------- строки

/** Метки, чек-лист, «общая», кто делает и кто сделал — подписи под названием. */
function Meta({ tags, checklistId, shared, author, assignee, doneBy, level }: { tags: string[]; checklistId: string | null; shared?: boolean; author?: string | null; assignee?: string | null; doneBy?: string | null; level?: string }) {
  const { data } = useApp();
  const list = checklistId ? data.checklists.find((c) => c.id === checklistId) : null;
  if (!tags.length && !list && !shared && !level) return null;
  const me = data.login ?? null;
  return (
    <span className="row-tags">
      {level && <span className="row-level">{level}</span>}
      {tags.map((t) => (
        <span key={t} className="tag">
          #{t}
        </span>
      ))}
      {list && (
        <span className="tag" title={`Чек-лист «${list.title}»`}>
          <Icon name="list" size={12} />
          {list.title}
          {(() => {
            const items = data.items.filter((i) => i.checklist_id === list.id);
            return items.length ? ` ${items.filter((i) => i.done).length}/${items.length}` : '';
          })()}
        </span>
      )}
      {shared && (
        <span className="tag" title={author ? `Общая, завёл(а) ${author}` : 'Общая задача семьи'}>
          <Icon name="users" size={12} /> {author ?? 'общая'}
        </span>
      )}
      {shared && assignee && (
        <span className="tag" data-me={assignee === me || undefined} title={`Делает ${assignee}`}>
          <Icon name="arrow" size={12} /> {assignee === me ? 'вам' : assignee}
        </span>
      )}
      {doneBy && (
        <span className="tag" title={`Отметил(а) ${doneBy}`}>
          <Icon name="check" size={12} /> {doneBy}
        </span>
      )}
    </span>
  );
}

/** Отметили галочкой: щелчок, галочка рисуется, строка схлопывается — потом отметка. */
function leaveRow(from: Element, then: () => void) {
  haptic();
  leave(from.closest('.swipe') ?? from.closest('.task-row'), then);
}

export function TaskRow({ task, onOpen, dash }: { task: Task; onOpen?: (t: Task) => void; dash?: boolean }) {
  const { complete, undo, remove, place, today } = useTaskActions();
  const done = !!task.done_at;
  // Чужое общее дело удалить нельзя (сервер не даст) — и свайп не предлагает.
  const canDelete = !task.household_id || !task.author;
  const where = taskPlace(task, today);
  const body = (
    <>
      <span className="row-title">
        <PriorityFlag p={task.priority} />
        {task.title}
      </span>
      <Meta tags={task.tags} checklistId={task.checklist_id} shared={!!task.household_id} author={task.author} assignee={task.assignee} doneBy={done ? task.done_by : null} />
    </>
  );
  return (
    <Swipe
      onRight={done ? undefined : () => complete(task)}
      actions={
        done
          ? []
          : [
              where === 'plan'
                ? { label: 'Из плана', icon: 'tasks', tone: 'warm' as const, onClick: () => place(task, 'inbox') }
                : { label: 'Сегодня', icon: 'calendar', tone: 'warm' as const, onClick: () => place(task, 'plan') },
              ...(where !== 'someday' ? [{ label: 'Потом', icon: 'clock', onClick: () => place(task, 'someday') }] : []),
              ...(canDelete ? [{ label: 'Удалить', icon: 'trash', tone: 'danger' as const, onClick: () => remove(task) }] : []),
            ]
      }
    >
      <div className="task-row">
        {/* Телефон: колонка времени у дел без времени — прочерк, как в макете. */}
        {dash && (
          <span className="row-meta row-dash" aria-hidden="true">
            —
          </span>
        )}
        {/* Кружок — отметить; текст — открыть задачу. Кнопку в label не кладём:
            диктор тогда путает, где галочка, а где «открыть». */}
        {onOpen ? (
          <div className={`check round${done ? ' done' : ''}`} style={{ flex: 1, minWidth: 0 }}>
            <label className="check-hit">
              <input type="checkbox" checked={done} onChange={(e) => (e.target.checked ? leaveRow(e.currentTarget, () => complete(task)) : undo(task))} aria-label={task.title} />
            </label>
            <button type="button" className="check-text task-open" onClick={() => onOpen(task)}>
              {body}
            </button>
          </div>
        ) : (
          <label className={`check round${done ? ' done' : ''}`} style={{ flex: 1, minWidth: 0 }}>
            <input type="checkbox" checked={done} onChange={(e) => (e.target.checked ? leaveRow(e.currentTarget, () => complete(task)) : undo(task))} aria-label={task.title} />
            <span className="check-text task-open">{body}</span>
          </label>
        )}
        {/* Входящие и «Когда-нибудь»: одна кнопка — взять на сегодня. */}
        {!done && onOpen && where !== 'plan' && (
          <button type="button" className="plan-btn" onClick={() => place(task, 'plan')} aria-label={`На сегодня: ${task.title}`}>
            На сегодня
          </button>
        )}
      </div>
    </Swipe>
  );
}

/**
 * Задача с напоминанием в свой день. Отметить можно сегодняшнюю и
 * просроченную (отметка ляжет на сегодня); будущую — только открыть.
 */
export function ReminderRow({ occ, date, time, onOpen, overdue, hideDate }: { occ: Occurrence; date: string; time: string; onOpen: (r: Reminder) => void; overdue?: boolean; hideDate?: boolean }) {
  const rem = useReminderActions();
  const moves = useDateMoves();
  const { now, data } = useApp();
  const today = localDay(now);
  const r = occ.reminder;
  const [later, setLater] = useState(false);
  const checkable = date === today || !!overdue;
  const late = date === today && !occ.done && minutesOf(time) < now.getHours() * 60 + now.getMinutes();
  const chore = date === today && r.rule.kind === 'after' && !occ.done && today > dueDay(r.rule, r.last_done);
  const body = (
    <>
      <span className="row-title">
        <PriorityFlag p={r.priority} />
        {r.title}
        {chore && <span className="chip chip-danger">давно пора</span>}
      </span>
      <Meta tags={r.tags} checklistId={r.checklist_id} shared={!!r.household_id} author={r.author} assignee={r.assignee} doneBy={occ.done ? data.done_by?.[occ.key] : null} level={ALERT_SHORT[r.alert]} />
    </>
  );
  return (
    <>
    <Swipe
      onRight={checkable && !occ.done ? () => rem.done(r, occ.slot, true) : undefined}
      actions={[
        ...(date === today && !occ.done ? [{ label: 'Позже', icon: 'clock', tone: 'warm' as const, onClick: () => setLater(true) }] : []),
        // Разовую — на завтра или сделать делом (чужую общую — только на
        // завтра: переводить может автор); повтор меняют в окне.
        ...(r.rule.kind === 'once'
          ? [
              ...(r.rule.date !== moves.tomorrow ? [{ label: 'Завтра', icon: 'calendar', onClick: () => moves.remTomorrow(r) }] : []),
              ...(!r.author ? [{ label: 'В дела', icon: 'tasks', onClick: () => moves.remUndate(r) }] : []),
            ]
          : [{ label: 'Изменить', icon: 'edit', onClick: () => onOpen(r) }]),
      ]}
    >
      <div className="task-row">
        {checkable ? (
          <div className={`check round${occ.done ? ' done' : ''}`} style={{ flex: 1, minWidth: 0 }}>
            <label className="check-hit">
              <input type="checkbox" checked={occ.done} onChange={(e) => (e.target.checked ? leaveRow(e.currentTarget, () => rem.done(r, occ.slot, true)) : rem.done(r, occ.slot, false))} aria-label={r.title} />
            </label>
            <button type="button" className="check-text task-open" onClick={() => onOpen(r)}>
              {body}
            </button>
          </div>
        ) : (
          <button type="button" className="check future" style={{ flex: 1, minWidth: 0 }} onClick={() => onOpen(r)}>
            <span className="future-dot" aria-hidden="true">
              <Icon name="bell" size={14} />
            </span>
            <span className="check-text task-open">{body}</span>
          </button>
        )}
        <span className="row-meta">
          {r.rule.kind !== 'once' && <Icon name="repeat" size={14} />}
          {!hideDate && (overdue || date > addDays(today, 1)) && <span>{shortDate(date, today)} ·</span>}
          <span className={`mono row-time${late || overdue ? ' late' : ''}`}>
            {time}
            {(late || overdue) && <span className="sr-only">, просрочено</span>}
          </span>
        </span>
      </div>
    </Swipe>
    {later && <LaterSheet occ={occ} onClose={() => setLater(false)} />}
    </>
  );
}

/** Как напоминание звучит — коротко, в строке. */
export const ALERT_SHORT: Record<Reminder['alert'], string> = { once: 'один раз', repeat: 'повторять', alarm: 'будильник' };

/**
 * Единое «Позже»: от того, что позже, — текущей минуты или времени
 * напоминания (прошедшее откладываем от «сейчас», будущее не сдвигаем
 * раньше), и не дальше полуночи — на завтра переносит свайп «Завтра» или окно.
 * То же предлагают карточка «Ближайшее», окно из push и строки списка.
 */
export function LaterSheet({ occ, onClose, onDone }: { occ: Occurrence; onClose: () => void; onDone?: () => void }) {
  const { now } = useApp();
  const rem = useReminderActions();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const base = Math.max(nowMin, minutesOf(occ.snoozedTo ?? occ.slot));
  const evening = 20 * 60 - base;
  const options: [string, number][] = [
    ['На 15 минут', 15],
    ['На 30 минут', 30],
    ['На час', 60],
    ['На 3 часа', 180],
    ...(evening > 180 ? ([['Вечером, в 20:00', evening]] as [string, number][]) : []),
  ];
  const fits = options.filter(([, m]) => base + m <= 24 * 60 - 1);
  return (
    <Sheet title="Напомнить позже" onClose={onClose}>
      <div className="later-list">
        <p className="later-what">{occ.reminder.title}</p>
        {fits.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>До полуночи меньше 15 минут — перенесите на завтра.</p>}
        {fits.map(([label, m]) => (
          <button
            key={m}
            type="button"
            className="btn btn-ghost later-opt"
            onClick={() => {
              rem.snooze(occ, base + m - nowMin);
              onClose();
              onDone?.();
            }}
          >
            <Icon name="clock" size={18} />
            <span style={{ flex: 1, textAlign: 'left' }}>{label}</span>
            <span className="mono" style={{ color: 'var(--muted)' }}>
              {hm(base + m)}
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- фильтры

interface Filter {
  tag: string | null;
  /** Не ниже этой важности; 0 — любая. */
  prio: Priority;
  /** В семье: только моё — личное, поручено мне или никому. */
  mine?: boolean;
}
const FILTER_KEY = 'lifedashboard:tasks-filter';

function loadFilter(): Filter {
  try {
    const f = JSON.parse(localStorage.getItem(FILTER_KEY) || 'null') as Filter | null;
    if (f && typeof f === 'object') return { tag: typeof f.tag === 'string' ? f.tag : null, prio: [0, 1, 2, 3].includes(f.prio) ? f.prio : 0, mine: !!f.mine };
  } catch {
    /* приватный режим */
  }
  return { tag: null, prio: 0 };
}

const PRIO_FILTERS: { v: Priority; label: string }[] = [
  { v: 0, label: 'Любая важность' },
  { v: 3, label: 'Только высокая' },
  { v: 2, label: 'Средняя и выше' },
  { v: 1, label: 'С любой отметкой' },
];

/** Часы (до минуты) и дата — шапка «Дел» на телефоне. */
function TasksClock() {
  const { now } = useApp();
  const two = (n: number) => String(n).padStart(2, '0');
  const date = now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' }).split(', ');
  return (
    <div className="tasks-clock only-mobile" aria-hidden="true">
      <span className="mono">
        {two(now.getHours())}:{two(now.getMinutes())}
      </span>
      <small>
        {date[0]}
        <br />
        {date[1]}
      </small>
    </div>
  );
}

/**
 * «Следующее»: ближайшее неотмеченное напоминание сегодня, время которого ещё
 * не прошло (просроченное — в списке и плашке на главной). Крупно, с кнопками.
 */
function NextCard({ groups }: { groups: Group[] }) {
  const { now } = useApp();
  const rem = useReminderActions();
  const [later, setLater] = useState(false);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const rows = (groups.find((g) => g.id === 'today')?.rows ?? []).filter((r): r is Extract<Row, { kind: 'rem' }> => r.kind === 'rem' && !r.occ.done && minutesOf(r.time) >= nowMin);
  const next = rows[0];
  if (!next) return null;
  const left = minutesOf(next.time) - nowMin;
  const inText = left === 0 ? 'сейчас' : left < 60 ? `через ${left} мин` : `через ${Math.floor(left / 60)} ч${left % 60 ? ` ${left % 60} мин` : ''}`;
  const r = next.occ.reminder;
  const list = r.checklist_id ? r.checklist_id : null;
  return (
    <section className="next-card" aria-label="Ближайшее напоминание">
      <div className="next-top">
        <span>Ближайшее</span>
        <span className="mono">
          {inText} · {next.time}
        </span>
      </div>
      <h2 className="next-title">{r.title}</h2>
      {(r.tags.length > 0 || list) && (
        <div className="next-tags">
          {r.tags.slice(0, 3).map((t) => (
            <span key={t}>{t}</span>
          ))}
          {list && <span>чек-лист</span>}
        </div>
      )}
      <div className="next-actions">
        <button type="button" className="next-done" onClick={() => rem.done(r, next.occ.slot, true)}>
          Сделано
        </button>
        <button type="button" className="next-later" onClick={() => setLater(true)}>
          Позже
        </button>
      </div>
      {later && <LaterSheet occ={next.occ} onClose={() => setLater(false)} />}
    </section>
  );
}

/**
 * Строка «Добавить» над списком: Enter — и дело записано. «завтра в 10»,
 * «в пятницу», «15.12 9:30» в тексте делают напоминание. Подробности — в окне.
 */
function QuickLine({ onMore }: { onMore: (t: { title: string; day?: string; time?: string; kind: 'task' | 'rem' }) => void }) {
  const { data, reload, toast, now } = useApp();
  const level = data.alarms_on ? 'alarm' : 'repeat';
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const today = localDay(now);
  const preview = text.trim() ? parseQuickTask(text, today, now.getHours() * 60 + now.getMinutes(), data.settings.deadline_time) : null;
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preview || busy) return;
    setBusy(true);
    try {
      if (preview.kind === 'task') await api('tasks', 'POST', { title: preview.title.slice(0, 200) });
      else await api('reminders', 'POST', { title: preview.title.slice(0, 120), times: [preview.time], rule: { kind: 'once', date: preview.date }, alert: level });
      setText('');
      await reload();
      toast(preview.kind === 'task' ? 'Дело во «Входящих»' : `Напомню ${shortDate(preview.date, today)} в ${preview.time}`);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form className="quick-line" onSubmit={add}>
      <label className="sr-only" htmlFor="quick-task">
        Добавить дело
      </label>
      <input id="quick-task" className="field" placeholder="Добавить… «завтра в 10» — станет напоминанием" value={text} onChange={(e) => setText(e.target.value)} enterKeyHint="done" />
      {preview && (
        <span className="quick-hint">
          <span>
            {preview.kind === 'task' ? 'Дело во «Входящие»' : `Напоминание ${shortDate(preview.date, today)} в ${preview.time} · ${ALERT_SHORT[level]}`} · Enter
          </span>
          <button
            type="button"
            className="td-link"
            onClick={() => {
              onMore(preview.kind === 'task' ? { kind: 'task', title: preview.title } : { kind: 'rem', title: preview.title, day: preview.date, time: preview.time });
              setText('');
            }}
          >
            Подробнее
          </button>
        </span>
      )}
    </form>
  );
}

/** Свои метки: переименовать, удалить (уберётся и из задач), добавить. */
function TagManager({ onClose }: { onClose: () => void }) {
  const { data, reload, toast } = useApp();
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(data.tags.map((t) => [t, t])));
  const [fresh, setFresh] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      await reload();
      toast(msg);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  if (confirm) {
    return (
      <Confirm
        title={`Удалить метку «${confirm}»?`}
        text="Метка уберётся и у всех задач, сами задачи останутся."
        action="Удалить"
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const t = confirm;
          setConfirm(null);
          run(() => api('tags/delete', 'POST', { name: t }), `Метка «${t}» удалена`);
        }}
      />
    );
  }
  return (
    <Sheet title="Метки" onClose={onClose}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {data.tags.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>Меток пока нет. Добавьте здесь или прямо в задаче.</p>}
        {data.tags.map((t) => (
          <div key={t} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <label className="sr-only" htmlFor={`tag-${t}`}>
              Название метки {t}
            </label>
            <input
              id={`tag-${t}`}
              className="field"
              style={{ flex: 1 }}
              maxLength={30}
              value={names[t] ?? t}
              onChange={(e) => setNames({ ...names, [t]: e.target.value })}
              onBlur={() => {
                const to = (names[t] ?? t).trim();
                if (to && to !== t) run(() => api('tags/rename', 'POST', { from: t, to }), 'Метка переименована');
              }}
            />
            <button className="icon-btn bare" type="button" aria-label={`Удалить метку «${t}»`} onClick={() => setConfirm(t)}>
              <Icon name="trash" size={18} />
            </button>
          </div>
        ))}
        <form
          style={{ display: 'flex', gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            const n = fresh.trim().replace(/^#/, '');
            if (!n) return;
            setFresh('');
            run(() => api('tags', 'POST', { name: n }), `Метка «${n}» добавлена`);
          }}
        >
          <label className="sr-only" htmlFor="tag-fresh">
            Новая метка
          </label>
          <input id="tag-fresh" className="field" style={{ flex: 1 }} maxLength={30} placeholder="Новая метка" value={fresh} onChange={(e) => setFresh(e.target.value)} />
          <button className="btn btn-primary" type="submit" disabled={!fresh.trim()}>
            <Icon name="plus" size={18} />
            <span className="btn-text">Добавить</span>
          </button>
        </form>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------- push

/**
 * Нажали на push: ?focus=<id>&slot=09:00 — показываем задачу крупно, с
 * кнопкой «Сделано» (на iPhone в уведомлении её нет).
 */
function PushFocus({ onClose }: { onClose: () => void }) {
  const { data, now, toast } = useApp();
  const params = useSearchParams();
  const rem = useReminderActions();
  const [later, setLater] = useState(false);
  const today = localDay(now);
  const todays = occurrencesOn(data.reminders, today, new Set(data.done), data.snoozed);
  const id = params.get('focus');
  const slot = params.get('slot');
  const reminder = id ? data.reminders.find((r) => r.id === id) : undefined;
  const focus = id ? todays.find((o) => o.reminder.id === id && (!slot || o.slot === slot)) ?? todays.find((o) => o.reminder.id === id) : undefined;
  const list = reminder?.checklist_id ? data.checklists.find((c) => c.id === reminder.checklist_id) : null;
  return (
    <Sheet title="Напоминание" onClose={onClose}>
      {!reminder ? (
        <p style={{ margin: 0, color: 'var(--muted)' }}>Этой задачи уже нет.</p>
      ) : !focus ? (
        <p style={{ margin: 0, color: 'var(--muted)' }}>«{reminder.title}» сегодня уже не по плану.</p>
      ) : (
        <div className="focus-card">
          <span className="mono" style={{ fontSize: 'calc(15px * var(--fs))', color: 'var(--muted)' }}>
            {focus.snoozedTo ?? focus.slot}
          </span>
          <p className="display focus-title">{reminder.title}</p>
          {list && (
            <span className="tag">
              <Icon name="list" size={12} />
              Чек-лист «{list.title}»
            </span>
          )}
          {focus.done ? (
            <p style={{ margin: 0, color: 'var(--accent-ink)', fontWeight: 600 }}>Уже отмечено — сделано.</p>
          ) : (
            <>
              <button
                className="btn btn-primary focus-done"
                type="button"
                onClick={() => {
                  rem.done(reminder, focus.slot, true, true);
                  toast('Сделано');
                  onClose();
                }}
              >
                <Icon name="check" size={22} />
                Сделано
              </button>
              <button className="btn btn-ghost" type="button" onClick={() => setLater(true)}>
                <Icon name="clock" size={18} />
                Позже
              </button>
              {later && <LaterSheet occ={focus} onClose={() => setLater(false)} onDone={onClose} />}
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

const NOTIFIED_KEY = 'lifedashboard:notified';
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Пока вкладка открыта — тост «Пора: …» в момент напоминания (push шлёт сервер). */
function useDueToasts() {
  const { data, now, toast } = useApp();
  useEffect(() => {
    const today = localDay(now);
    const cur = hm(now.getHours() * 60 + now.getMinutes());
    let shown: string[] = [];
    try {
      shown = JSON.parse(sessionStorage.getItem(NOTIFIED_KEY) || '[]');
    } catch {
      shown = [];
    }
    for (const o of occurrencesOn(data.reminders, today, new Set(data.done), data.snoozed)) {
      const t = o.snoozedTo ?? o.slot;
      const key = `${today}:${o.key}:${t}`;
      if (o.done || t !== cur || shown.includes(key)) continue;
      shown.push(key);
      toast(`Пора: ${o.reminder.title}`);
    }
    try {
      sessionStorage.setItem(NOTIFIED_KEY, JSON.stringify(shown.slice(-100)));
    } catch {
      /* приватный режим */
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);
}

// ---------------------------------------------------------------- напоминание с выключателем

/**
 * Напоминание как будильник: крупное время, название, «когда · как звучит» и
 * выключатель. Выключенное не звонит и не просрочивается — лежит серым, пока
 * не включите (или не удалите в окне).
 */
function RemSwitchRow({ r, onOpen }: { r: Reminder; onOpen: (r: Reminder) => void }) {
  const { mutate, toast, now } = useApp();
  const today = localDay(now);
  const on = r.enabled;
  // Чужое общее выключить нельзя (сервер не даст) — как и удалить.
  const foreign = !!r.author;
  const toggle = () => {
    const flip = (v: boolean) =>
      mutate(
        (d) => {
          const all = [...d.reminders, ...(d.remindersOff ?? [])].map((x) => (x.id === r.id ? { ...x, enabled: v } : x));
          return { ...d, reminders: all.filter((x) => x.enabled), remindersOff: all.filter((x) => !x.enabled) };
        },
        () => api(`reminders/${r.id}`, 'PATCH', { enabled: v }),
      );
    haptic();
    flip(!on);
    toast(on ? `Выключено: «${r.title}» — не будет напоминать` : `Включено: «${r.title}»`, () => flip(on));
  };
  const when = r.rule.kind === 'once' ? shortDate(r.rule.date, today) : describe(r.rule);
  return (
    <div className="rem-alarm" data-off={!on || undefined}>
      <button type="button" className="rem-alarm-open" onClick={() => onOpen(r)}>
        <span className="mono rem-alarm-time">{r.times.join(' · ')}</span>
        <span className="rem-alarm-t">
          <b>{r.title}</b>
          <small>
            {when} · {on ? ALERT_SHORT[r.alert] : 'выключено'}
          </small>
        </span>
      </button>
      <label className="rem-sw">
        <input type="checkbox" role="switch" checked={on} disabled={foreign} onChange={toggle} aria-label={`Напоминать: ${r.title}`} title={foreign ? `Выключить может только ${r.author}` : undefined} />
        <span aria-hidden="true" />
      </label>
    </div>
  );
}

// ---------------------------------------------------------------- экран

type Tab = 'tasks' | 'rem';

/**
 * «Дела» — две разные вещи на двух вкладках:
 *   Дела        — без времени: план на сегодня (у каждого свой, утром
 *                 пустой), входящие, «когда-нибудь»;
 *   Напоминания — по времени: ближайшее, по дням, повторяющиеся, выключенные.
 * Одно в другое — явно (окно, свайп «В дела»), с той же историей отметок.
 * Данные устроены так, что можно перейти и к «одному делу» (вариант «Б»).
 */
export default function Tasks() {
  const { data, now } = useApp();
  const router = useRouter();
  const params = useSearchParams();
  const phone = useIsPhone();
  const today = localDay(now);
  const tab: Tab = params.get('tab') === 'rem' ? 'rem' : 'tasks';
  const [dialog, setDialog] = useState<DialogTarget>(null);
  const [day, setDay] = useState<string | null>(null);
  const [filter, setFilterState] = useState<Filter>({ tag: null, prio: 0 });
  const [managing, setManaging] = useState(false);
  const [someday, setSomedayState] = useState(false);
  useEffect(() => {
    try {
      setSomedayState(localStorage.getItem('tasks:someday') === '1');
    } catch {
      /* приватный режим */
    }
  }, []);
  const setSomeday = (v: boolean) => {
    setSomedayState(v);
    try {
      localStorage.setItem('tasks:someday', v ? '1' : '0');
    } catch {
      /* не запомним */
    }
  };
  useDueToasts();

  useEffect(() => setFilterState(loadFilter()), []);
  const setFilter = (f: Filter) => {
    setFilterState(f);
    try {
      localStorage.setItem(FILTER_KEY, JSON.stringify(f));
    } catch {
      /* приватный режим */
    }
  };

  // Пришли из поиска, с Главной, из Telegram: ?open=<id> или ?edit=<id> —
  // дело или напоминание, всё равно (раньше ?open= с напоминанием не открывался);
  // ?new=1[&kind=task|rem&date=…&time=…&title=…].
  useEffect(() => {
    const id = params.get('open') ?? params.get('edit');
    const t = id ? data.tasks.find((x) => x.id === id) : null;
    const r = id ? data.reminders.find((x) => x.id === id) ?? data.remindersOff?.find((x) => x.id === id) : null;
    if (t) setDialog({ task: t });
    else if (r) setDialog({ reminder: r });
    else if (params.get('new')) {
      const k = params.get('kind');
      setDialog({ day: params.get('date') ?? undefined, time: params.get('time') ?? undefined, title: params.get('title') ?? undefined, kind: k === 'task' || k === 'rem' ? k : undefined });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  const closeDialog = () => {
    const was = dialog;
    setDialog(null);
    if (params.get('open') || params.get('edit') || params.get('new')) router.replace(`/tasks?tab=${was && 'reminder' in was ? 'rem' : was && 'task' in was ? 'tasks' : tab}`);
  };
  const go = (t: Tab) => {
    if (t === tab) return;
    haptic();
    router.replace(`/tasks?tab=${t}`, { scroll: false });
  };

  const tags = knownTags(data.tags, data.tasks, [...data.reminders, ...(data.remindersOff ?? [])]);
  // Фильтр — только когда есть по чему: метки завели, важность где-то стоит.
  const useTags = tags.length > 0;
  const usePrio = data.tasks.some((t) => t.priority > 0) || data.reminders.some((r) => r.priority > 0);
  const tag = useTags && filter.tag && tags.includes(filter.tag) ? filter.tag : null;
  const prio = usePrio ? filter.prio : 0;
  // «Мои» — когда в семье кому-то что-то поручено.
  const useMine = !!data.household && [...data.tasks, ...data.reminders].some((x) => x.assignee);
  const mine = useMine && !!filter.mine;
  const me = data.login ?? '';
  const pass = (x: { tags: string[]; priority: Priority; household_id: string | null; assignee: string | null }) =>
    (!tag || x.tags.includes(tag)) && x.priority >= prio && (!mine || isMine(x, me));
  const tasks = data.tasks.filter(pass);
  const reminders = data.reminders.filter(pass);
  const remindersOff = (data.remindersOff ?? []).filter(pass);
  const doneSet = useMemo(() => new Set(data.done), [data.done]);
  const groups = timeline(tasks, reminders, today, doneSet, data.snoozed);
  const group = (id: Group['id']) => groups.find((g) => g.id === id)?.rows ?? [];
  const dots = (d: string) => agendaFor(d, reminders, today, doneSet);
  // Отмеченное сегодня уходит в свёрнутый блок «Сделано» своей вкладки.
  const doneToday = tasks.filter((t) => data.tasksDoneToday.includes(t.id) && t.done_at);
  const doneRems = group('today').filter((r) => r.kind === 'rem' && r.occ.done);
  const remGroups = groups
    .filter((g) => g.id === 'overdue' || g.id === 'today' || g.id === 'tomorrow' || g.id === 'later')
    .map((g) => (g.id === 'today' ? { ...g, rows: g.rows.filter((r) => !(r.kind === 'rem' && r.occ.done)) } : g))
    .filter((g) => g.rows.length > 0);
  const repeating = reminders.filter((r) => r.rule.kind !== 'once');
  const moves = useDateMoves();
  const overdueRems = [...new Map(group('overdue').flatMap((r) => (r.kind === 'rem' ? [[r.occ.reminder.id, r.occ.reminder] as const] : []))).values()];
  const filtered = !!tag || prio > 0 || mine;
  // Праздник «день закрыт» — по всем делам дня, а не по отфильтрованным.
  const leftAll = leftToday(timeline(data.tasks, data.reminders, today, doneSet, data.snoozed));
  useDayClosed(leftAll, leftAll + data.done.length + data.tasksDoneToday.length, () => document.querySelector('.tasks-head'));

  const open = (r: Reminder) => setDialog({ reminder: r });
  const row = (r: Row, overdue = false, hideDate = false) =>
    r.kind === 'task' ? (
      <TaskRow key={r.key} task={r.task} onOpen={(t) => setDialog({ task: t })} dash />
    ) : (
      <ReminderRow key={r.key} occ={r.occ} date={r.date} time={r.time} onOpen={open} overdue={overdue} hideDate={hideDate} />
    );

  // Выбранный в календаре день: его напоминания (сегодня — с галочками).
  const dayRows = (d: string): Row[] => {
    if (d === today) return group('today');
    return agendaFor(d, reminders, today).map((i) => {
      const r = reminders.find((x) => x.id === i.id)!;
      return { kind: 'rem', key: i.key, occ: { reminder: r, slot: i.time, key: occurrenceKey(r.id, i.time), done: false, snoozedTo: null }, date: d, time: i.time };
    });
  };

  const resetFilter = (
    <p style={{ margin: 0, color: 'var(--muted)' }}>
      По этому фильтру ничего нет.{' '}
      <button className="add-line" type="button" style={{ display: 'inline', padding: 0 }} onClick={() => setFilter({ tag: null, prio: 0 })}>
        Сбросить фильтр
      </button>
    </p>
  );

  const filters = (useTags || usePrio || useMine) && (
    <div className="task-filters" data-tour="tasks-filters">
      {useMine && (
        <button className="chip" type="button" aria-pressed={mine} onClick={() => setFilter({ ...filter, mine: !mine })}>
          <Icon name="users" size={14} />
          Мои
        </button>
      )}
      {useTags && (
        <div className="chip-scroll" role="group" aria-label="Метки">
          <button className="chip" type="button" aria-pressed={!tag} onClick={() => setFilter({ ...filter, tag: null })}>
            Все метки
          </button>
          {tags.map((t) => (
            <button key={t} className="chip" type="button" aria-pressed={tag === t} onClick={() => setFilter({ ...filter, tag: tag === t ? null : t })}>
              #{t}
            </button>
          ))}
          <button className="chip" type="button" onClick={() => setManaging(true)}>
            <Icon name="edit" size={14} />
            {tags.length ? 'Метки' : 'Добавить метки'}
          </button>
        </div>
      )}
      {usePrio && (
        <>
          <label className="sr-only" htmlFor="prio-filter">
            Важность
          </label>
          <select id="prio-filter" className="field prio-select" data-on={filter.prio > 0 || undefined} value={filter.prio} onChange={(e) => setFilter({ ...filter, prio: Number(e.target.value) as Priority })}>
            {PRIO_FILTERS.map((p) => (
              <option key={p.v} value={p.v}>
                {p.label}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );

  const groupHead = (id: string, title: string, n: number, extra?: React.ReactNode, tone?: 'danger') => (
    <div className="day-head">
      <h2 className="group-title day-title" id={`g-${id}`} data-tone={tone}>
        {title}
        <span className="day-count">{n}</span>
      </h2>
      {extra}
    </div>
  );

  // ---- вкладка «Дела»
  const plan = group('plan');
  const inbox = group('inbox');
  const later = group('someday');
  // Плана и входящих нет, а «Когда-нибудь» есть (так будет сразу после
  // перехода: все прежние дела там) — раскроем, чтобы дела не «пропали».
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current || plan.length + inbox.length > 0 || later.length === 0) return;
    opened.current = true;
    setSomedayState(true);
  }, [plan.length, inbox.length, later.length]);
  const tasksList = (
    <div className="day-groups">
      {plan.length + inbox.length + later.length + doneToday.length === 0 ? (
        filtered ? (
          resetFilter
        ) : (
          <Empty icon="tasks" title="Дел нет — можно выдохнуть" action="Записать дело" onAction={() => setDialog({ kind: 'task' })} />
        )
      ) : (
        <>
          <section aria-labelledby="g-plan">
            {groupHead('plan', 'План на сегодня', plan.length)}
            {plan.length ? (
              <div className="rows-card">{plan.map((r) => row(r))}</div>
            ) : (
              <p className="plan-empty">{inbox.length ? 'Пока пусто. Возьмите дела из «Входящих» — кнопкой «На сегодня».' : later.length ? 'Пока пусто. Возьмите нужные из «Когда-нибудь» ниже — кнопкой «На сегодня».' : doneToday.length ? 'Всё из плана сделано.' : 'Пока пусто.'}</p>
            )}
          </section>
          {inbox.length > 0 && (
            <section aria-labelledby="g-inbox">
              {groupHead('inbox', 'Входящие', inbox.length)}
              <div className="rows-card">{inbox.map((r) => row(r))}</div>
            </section>
          )}
          {later.length > 0 && (
            // «Когда-нибудь» — свёрнуто; раскрыли — запомним.
            <details className="someday" open={someday} onToggle={(e) => setSomeday((e.currentTarget as HTMLDetailsElement).open)}>
              <summary className="group-title day-title">
                Когда-нибудь
                <span className="day-count">{later.length}</span>
              </summary>
              <div className="rows-card">{later.map((r) => row(r))}</div>
            </details>
          )}
          {doneToday.length > 0 && (
            <details className="done-block">
              <summary>
                <Icon name="check" size={16} />
                Сделано сегодня · {doneToday.length}
              </summary>
              <div className="rows-card">
                {sortTasks(doneToday).map((t) => (
                  <TaskRow key={t.id} task={t} dash />
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </div>
  );

  // ---- вкладка «Напоминания»
  const rowsOfDay = day ? dayRows(day) : [];
  const remsList = day ? (
    <section aria-labelledby="day-head">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <h2 className="group-title day-title" id="day-head" style={{ flex: 1 }}>
          {dayHead(day, today)}
        </h2>
        {day >= today && (
          <button className="btn btn-ghost" type="button" style={{ minHeight: 36, padding: '4px 10px' }} onClick={() => setDialog({ day, kind: 'rem' })}>
            <Icon name="plus" size={16} />
            На этот день
          </button>
        )}
        <button className="icon-btn bare" type="button" aria-label="Показать все напоминания" title="Все напоминания" onClick={() => setDay(null)}>
          <Icon name="x" size={18} />
        </button>
      </div>
      <HolidayNote day={day} />
      {rowsOfDay.length === 0 ? <p style={{ margin: '4px 0 0', color: 'var(--muted)' }}>На этот день ничего нет.</p> : <div className="rows-card">{rowsOfDay.map((r) => row(r, false, true))}</div>}
    </section>
  ) : (
    <div className="day-groups">
      {remGroups.length + doneRems.length + repeating.length + remindersOff.length === 0 &&
        (filtered ? resetFilter : <Empty icon="bell" title="Напоминаний нет" action="Добавить напоминание" onAction={() => setDialog({ kind: 'rem', day: today })} />)}
      {remGroups.length === 0 && doneRems.length > 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>На сегодня всё отмечено.</p>}
      {remGroups.map((g) =>
        phone && g.id === 'later' ? (
          // «Скоро» на телефоне — свёрнуто: раскрыли и видно.
          <details key={g.id} className="someday">
            <summary className="group-title day-title">
              {g.title}
              <span className="day-count">{g.rows.length}</span>
            </summary>
            <div className="rows-card">{g.rows.map((r) => row(r))}</div>
          </details>
        ) : (
          <section key={g.id} aria-labelledby={`g-${g.id}`}>
            {groupHead(
              g.id,
              g.title,
              g.rows.length,
              g.id === 'overdue' && overdueRems.length > 0 && (
                <button className="btn btn-ghost day-action" type="button" onClick={() => moves.remsToday(overdueRems)}>
                  <Icon name="calendar" size={16} />
                  Всё на сегодня
                </button>
              ),
              g.id === 'overdue' ? 'danger' : undefined,
            )}
            <div className={`rows-card${g.id === 'overdue' ? ' overdue' : ''}`}>{g.rows.map((r) => row(r, g.id === 'overdue'))}</div>
          </section>
        ),
      )}
      {doneRems.length > 0 && (
        <details className="done-block">
          <summary>
            <Icon name="check" size={16} />
            Отмечено сегодня · {doneRems.length}
          </summary>
          <div className="rows-card">{doneRems.map((r) => row(r))}</div>
        </details>
      )}
      {repeating.length > 0 && (
        <section aria-labelledby="g-repeat">
          {groupHead('repeat', 'Повторяются', repeating.length)}
          <div className="rows-card">
            {repeating.map((r) => (
              <RemSwitchRow key={r.id} r={r} onOpen={open} />
            ))}
          </div>
        </section>
      )}
      {remindersOff.length > 0 && (
        <section aria-labelledby="g-off">
          {groupHead('off', 'Выключены', remindersOff.length)}
          <div className="rows-card">
            {remindersOff.map((r) => (
              <RemSwitchRow key={r.id} r={r} onOpen={open} />
            ))}
          </div>
        </section>
      )}
    </div>
  );

  const pickDay = (d: string) => setDay(d === day ? null : d);
  const vac = (d: string) => vacationOn(data.vacations.list, d);
  const onVacation = vac(today);
  const add = () => setDialog(tab === 'rem' ? { kind: 'rem', day: day && day >= today ? day : today } : { kind: 'task' });
  const more = (t: { title: string; day?: string; time?: string; kind: 'task' | 'rem' }) => setDialog(t);
  // Счётчики вкладок — без фильтра, как «осталось» на Главной.
  const allGroups = timeline(data.tasks, data.reminders, today, doneSet, data.snoozed);
  const nPlan = allGroups.find((g) => g.id === 'plan')?.rows.filter((r) => r.kind === 'task' && !r.task.done_at).length ?? 0;
  const nRem = leftToday(allGroups) - nPlan;

  return (
    <>
      <div className="page-head tasks-head">
        <h1 className="h1 display" style={{ flex: 1 }}>
          Дела
        </h1>
        {/* На телефоне справа от заголовка — время, ниже — вкладки в цветной шапке. */}
        <TasksClock />
        {phone && <SectionTabs items={TASKS_TABS} label="Дела или напоминания" />}
        {!phone && (
          <>
            <div className="tabs-row tasks-tabs" role="group" aria-label="Дела или напоминания">
              <button type="button" aria-pressed={tab === 'tasks'} onClick={() => go('tasks')}>
                Дела
                {nPlan > 0 && <span className="badge">{nPlan}</span>}
              </button>
              <button type="button" aria-pressed={tab === 'rem'} onClick={() => go('rem')}>
                <Icon name="bell" size={16} />
                Напоминания
                {nRem > 0 && <span className="badge">{nRem}</span>}
              </button>
            </div>
            <button className="btn btn-primary" type="button" onClick={add}>
              <Icon name="plus" size={18} />
              {tab === 'rem' ? 'Напоминание' : 'Дело'}
            </button>
          </>
        )}
      </div>

      <div className={`tasks-layout${tab === 'tasks' ? ' tasks-single' : ''}`}>
        <div className="tasks-main">
          {onVacation && (
            <Link href="/vacations" className="vac-now">
              <Icon name="sun" size={18} />
              <span>
                Отпуск до {new Date(`${onVacation.end}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}.{onVacation.pause ? ' Повторы на паузе.' : ''}
              </span>
            </Link>
          )}
          {tab === 'rem' && !day && <NextCard groups={groups} />}
          {!day && <QuickLine onMore={more} />}
          {filters}
          {tab === 'tasks' ? tasksList : remsList}
          {/* Телефон: неделя свёрнута в «Календарь»; выбрали день — раскрыта. */}
          {phone && tab === 'rem' && (
            <details className="tasks-week" open={!!day || undefined}>
              <summary>
                <Icon name="calendar" size={16} />
                Календарь
              </summary>
              <WeekStrip key="week" sel={day ?? today} today={today} onPick={pickDay} dots={dots} vacation={vac} />
            </details>
          )}
        </div>
        {!phone && tab === 'rem' && (
          <aside className="tasks-side">
            <section className="card" aria-label="Календарь напоминаний">
              <WeekStrip key="month" sel={day ?? today} today={today} onPick={pickDay} dots={dots} vacation={vac} alwaysMonth />
              <p style={{ margin: 0, fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>
                {day ? (
                  <button className="add-line" type="button" style={{ padding: 0 }} onClick={() => setDay(null)}>
                    Показать все напоминания
                  </button>
                ) : (
                  'Точки — напоминания. Нажмите день — покажу его напоминания.'
                )}
              </p>
            </section>
          </aside>
        )}
      </div>

      {phone && <Fab label={tab === 'rem' ? 'Добавить напоминание' : 'Записать дело'} onClick={add} />}
      {dialog && <TaskDialog key={'task' in dialog ? dialog.task.id : 'reminder' in dialog ? dialog.reminder.id : 'new'} target={dialog} onClose={closeDialog} />}
      {managing && <TagManager onClose={() => setManaging(false)} />}
      {params.get('focus') && <PushFocus onClose={() => router.replace('/tasks?tab=rem')} />}
    </>
  );
}
