'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { localDay, plural } from '@/lib/dates';
import { countryName } from '@/lib/holidays';
import { spanDays, vacationOn, yearCount, type Vacation, type Vacations as VacationData } from '@/lib/vacations';
import { useApp } from './AppShell';
import Confirm from './Confirm';
import Empty from './Empty';
import { Icon } from './icons';
import { WeekStrip } from './MiniCalendar';
import { Fab, Sheet, useIsPhone } from './Phone';
import RangePicker, { fieldDate, type Edge } from './RangePicker';

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const dm = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;

/** «1–14 июля», «28 декабря – 4 января 2027». */
export function vacationDates(v: Pick<Vacation, 'start' | 'end'>, today: string): string {
  const year = (d: string) => (d.slice(0, 4) !== today.slice(0, 4) ? ` ${d.slice(0, 4)}` : '');
  if (v.start === v.end) return dm(v.start) + year(v.start);
  if (v.start.slice(0, 7) === v.end.slice(0, 7)) return `${Number(v.start.slice(8))}–${dm(v.end)}${year(v.end)}`;
  if (v.start.slice(0, 4) !== v.end.slice(0, 4)) return `${dm(v.start)} ${v.start.slice(0, 4)} – ${dm(v.end)} ${v.end.slice(0, 4)}`;
  return `${dm(v.start)} – ${dm(v.end)}${year(v.end)}`;
}

const days = (n: number) => plural(n, 'день', 'дня', 'дней');

type Edit = { vacation?: Vacation; start?: string };

/**
 * Отпуска: периоды на календаре, счёт дней за год (сколько положено —
 * задаёт человек) и пауза повторяющихся напоминаний в эти дни
 * (src/lib/push.ts). Нажали свободный день — новый отпуск с него.
 */
export default function Vacations() {
  const { data, now, reload, toast } = useApp();
  const phone = useIsPhone();
  const today = localDay(now);
  const thisYear = Number(today.slice(0, 4));
  const { list, allowance } = data.vacations;
  // Счёт — за выбранный год: отпуск на следующий год (в декабре планируют
  // январь) считается в своём году, а не пропадает из счётчика.
  const lastYear = Math.max(thisYear, ...list.map((v) => Number(v.end.slice(0, 4))));
  const firstYear = Math.min(thisYear, ...list.map((v) => Number(v.start.slice(0, 4))));
  // В этом году впереди отпусков нет, а в следующем есть — сразу его счёт.
  const [pickedYear, setYear] = useState(() => {
    const next = list.find((v) => v.end >= today);
    return next ? Math.max(thisYear, Number(next.start.slice(0, 4))) : thisYear;
  });
  const [sel, setSel] = useState(today);
  const [edit, setEdit] = useState<Edit | null>(null);
  // Удалили последний отпуск того года — счёт возвращается в доступные годы.
  const year = Math.min(lastYear, Math.max(firstYear, pickedYear));
  // Дошли до края — кнопка выключается; фокус не теряем, переводим на соседнюю.
  const prevRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const goYear = (y: number) => {
    setYear(y);
    // Соседняя кнопка включится только после отрисовки — фокус туда следом.
    const to = y <= firstYear ? nextRef : y >= lastYear ? prevRef : null;
    if (to) setTimeout(() => to.current?.focus(), 0);
  };
  const count = yearCount(list, year, today, allowance);
  const current = vacationOn(list, today);
  const ahead = list.filter((v) => v.end >= today);
  const past = list.filter((v) => v.end < today && v.end.slice(0, 4) === String(thisYear)).reverse();
  // Семья: кто когда в отпуске (только показанные семье и ещё не прошедшие).
  const family = (data.vacations.family ?? []).filter((v) => v.end >= today);

  const saveAllowance = async (raw: string) => {
    const n = raw.trim() === '' ? null : Number(raw);
    if (n === allowance) return;
    try {
      await api('vacations/allowance', 'PUT', { days: n });
      await reload();
      toast('Сохранено');
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const pick = (day: string) => {
    setSel(day);
    const v = vacationOn(list, day);
    setEdit(v ? { vacation: v } : { start: day });
  };

  const row = (v: Vacation) => (
    <li key={v.id}>
      <button type="button" className="vac-row" onClick={() => setEdit({ vacation: v })}>
        <span className="vac-icon" aria-hidden="true">
          <Icon name="suitcase" size={18} />
        </span>
        <span className="vac-text">
          <b>{v.title}</b>
          <small>
            {vacationDates(v, today)} · {days(spanDays(v.start, v.end))}
            {v.start <= today && today <= v.end ? ' · сейчас' : ''}
          </small>
        </span>
        {v.shared && (
          <span className="tag" title="Видно семье">
            <Icon name="users" size={12} />
          </span>
        )}
        {v.pause && (
          <span className="tag" title="Повторяющиеся напоминания в эти дни не приходят">
            <Icon name="bell" size={12} />
            пауза
          </span>
        )}
      </button>
    </li>
  );

  return (
    <>
      <div className="page-head">
        <h1 className="h1 display" style={{ flex: 1 }}>
          Отпуска
        </h1>
        {!phone && (
          <button className="btn btn-primary" type="button" onClick={() => setEdit({})}>
            <Icon name="plus" size={18} />
            Добавить отпуск
          </button>
        )}
      </div>

      {current && (
        <p className="vac-now" role="status">
          <Icon name="sun" size={18} />
          <span>
            Вы в отпуске до {dm(current.end)}.{current.pause ? ' Повторяющиеся напоминания на паузе.' : ''}
          </span>
        </p>
      )}

      <div className="tasks-layout vac-layout">
        <div className="tasks-main" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section className="card" aria-labelledby="vac-count">
            <div className="vac-year">
              <h2 className="card-title display" id="vac-count">
                <Icon name="calendar" />
                {year} год
              </h2>
              {lastYear > firstYear && (
                <div className="vac-year-nav">
                  <button ref={prevRef} type="button" className="icon-btn" aria-label="Предыдущий год" disabled={year <= firstYear} onClick={() => goYear(year - 1)}>
                    <Icon name="back" size={18} />
                  </button>
                  <button ref={nextRef} type="button" className="icon-btn" aria-label="Следующий год" disabled={year >= lastYear} onClick={() => goYear(year + 1)} style={{ transform: 'scaleX(-1)' }}>
                    <Icon name="back" size={18} />
                  </button>
                </div>
              )}
            </div>
            <div className="vac-stats">
              <div>
                <b className="mono">{count.taken}</b>
                <small>уже отдохнули</small>
              </div>
              <div>
                <b className="mono">{count.planned}</b>
                <small>запланировано</small>
              </div>
              {count.left !== null && (
                <div data-tone={count.left < 0 ? 'danger' : undefined}>
                  <b className="mono">{Math.abs(count.left)}</b>
                  <small>{count.left < 0 ? 'сверх положенного' : 'осталось'}</small>
                </div>
              )}
            </div>
            {allowance !== null && allowance > 0 && (
              <div className="vac-bar" aria-hidden="true">
                <i style={{ width: `${Math.min(100, (count.taken / allowance) * 100)}%` }} />
                <i data-plan style={{ width: `${Math.max(0, Math.min(100 - (count.taken / allowance) * 100, (count.planned / allowance) * 100))}%` }} />
              </div>
            )}
            <div className="fld" style={{ maxWidth: 220 }}>
              <label className="label" htmlFor="vac-allowance">
                Положено дней в году
              </label>
              <input
                id="vac-allowance"
                key={allowance ?? 'none'}
                className="field mono"
                type="number"
                inputMode="numeric"
                min={0}
                max={366}
                placeholder="Например, 28"
                defaultValue={allowance ?? ''}
                onBlur={(e) => saveAllowance(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            </div>
          </section>

          {list.length === 0 && family.length === 0 ? (
            <Empty icon="suitcase" title="Отпусков пока нет" action="Добавить отпуск" onAction={() => setEdit({})} />
          ) : (
            <>
              {ahead.length > 0 && (
                <section aria-labelledby="vac-ahead">
                  <h2 className="group-title" id="vac-ahead">
                    Впереди
                  </h2>
                  <ul className="vac-list">{ahead.map(row)}</ul>
                </section>
              )}
              {family.length > 0 && (
                <section aria-labelledby="vac-family">
                  <h2 className="group-title" id="vac-family">
                    Семья
                  </h2>
                  <ul className="vac-list">
                    {family.map((f) => (
                      <li key={f.id}>
                        <div className="vac-row">
                          <span className="vac-icon" aria-hidden="true">
                            <Icon name="users" size={18} />
                          </span>
                          <span className="vac-text">
                            <b>
                              {f.login} · {f.title}
                            </b>
                            <small>
                              {vacationDates(f, today)} · {days(spanDays(f.start, f.end))}
                              {f.start <= today && today <= f.end ? ' · сейчас' : ''}
                            </small>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              {past.length > 0 && (
                <section aria-labelledby="vac-past">
                  <h2 className="group-title" id="vac-past">
                    Прошли в этом году
                  </h2>
                  <ul className="vac-list">{past.map(row)}</ul>
                </section>
              )}
            </>
          )}
        </div>

        <aside className="tasks-side">
          <section className="card" aria-label="Календарь отпусков">
            <WeekStrip sel={sel} today={today} onPick={pick} dots={() => []} vacation={(d) => vacationOn(list, d)} alwaysMonth />
            <p style={{ margin: 0, fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>Нажмите свободный день — начнём отпуск с него. Отпуск на календаре — открыть его.</p>
            <p style={{ margin: 0, fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>
              {data.settings.holidays_on === false ? 'Праздники не показываются' : `Праздники: ${countryName(data.settings.holiday_country ?? 'RU')}`} ·{' '}
              <Link href="/settings#set-holidays">настроить</Link>
            </p>
          </section>
        </aside>
      </div>

      {phone && <Fab label="Добавить отпуск" onClick={() => setEdit({})} />}
      {edit && (
        <VacationSheet
          key={edit.vacation?.id ?? edit.start ?? 'new'}
          edit={edit}
          today={today}
          onClose={() => setEdit(null)}
          onSaved={(start) => setYear(Number(start.slice(0, 4)))}
        />
      )}
    </>
  );
}

function VacationSheet({ edit, today, onClose, onSaved }: { edit: Edit; today: string; onClose: () => void; onSaved: (start: string) => void }) {
  const { data, reload, toast } = useApp();
  const v = edit.vacation;
  const [title, setTitle] = useState(v?.title ?? '');
  // Новый: даты выбирают в календаре — он открывается сразу (с дня, если его нажали).
  const [start, setStart] = useState<string | null>(v?.start ?? edit.start ?? null);
  const [end, setEnd] = useState<string | null>(v?.end ?? null);
  const [picking, setPicking] = useState<Edge | null>(v ? null : edit.start ? 'end' : 'start');
  const [pause, setPause] = useState(v?.pause ?? true);
  // В семье новый отпуск сразу видно остальным — для того полоса и нужна.
  const [shared, setShared] = useState(v?.shared ?? !!data.household);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  const n = start && end ? spanDays(start, end) : 0;

  const run = async (fn: () => Promise<unknown>, ok: string, savedStart?: string) => {
    setBusy(true);
    try {
      await fn();
      await reload();
      // Счётчик — на год этого отпуска: видно, что дни вычлись.
      if (savedStart) onSaved(savedStart);
      toast(ok);
      onClose();
    } catch (e) {
      toast((e as Error).message);
      setBusy(false);
    }
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!start || !end) return setPicking(start ? 'end' : 'start');
    const body: Partial<VacationData['list'][number]> = { title: title.trim() || 'Отпуск', start, end, pause, shared: !!data.household && shared };
    run(() => (v ? api(`vacations/${v.id}`, 'PATCH', body) : api('vacations', 'POST', body)), v ? 'Отпуск изменён' : `Отпуск добавлен: ${days(n)}`, start);
  };

  return (
    <>
      <Sheet title={v ? 'Отпуск' : 'Новый отпуск'} onClose={onClose}>
        <form className="vac-form" onSubmit={submit}>
          <div className="fld">
            <label className="label" htmlFor="vac-title">
              Название
            </label>
            <input id="vac-title" className="field" maxLength={60} placeholder="Отпуск" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="vac-dates" role="group" aria-label="Даты">
            {(['start', 'end'] as const).map((k) => {
              const d = k === 'start' ? start : end;
              return (
                <button key={k} type="button" className="field rp-field" onClick={() => setPicking(k === 'end' && !start ? 'start' : k)}>
                  <small>{k === 'start' ? 'Начало' : 'Конец'}</small>
                  <b data-empty={!d || undefined}>{d ? fieldDate(d, today) : 'Выбрать'}</b>
                  <Icon name="calendar" size={18} />
                </button>
              );
            })}
          </div>
          <p className="vac-span" aria-live="polite">
            {n > 0 ? `${days(n)}, календарных` : 'Выберите даты в календаре'}
          </p>
          <label className="check" style={{ padding: 0 }}>
            <input type="checkbox" checked={pause} onChange={(e) => setPause(e.target.checked)} />
            <span className="check-text">Не присылать повторяющиеся напоминания и вечерний итог. Разовые придут как обычно.</span>
          </label>
          {data.household && (
            <label className="check" style={{ padding: 0 }}>
              <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
              <span className="check-text">Показать семье — увидят даты и название</span>
            </label>
          )}
          <div className="vac-actions">
            {v && (
              <button className="btn btn-danger-ghost" type="button" disabled={busy} onClick={() => setRemoving(true)}>
                <Icon name="trash" size={18} />
                Удалить
              </button>
            )}
            <span style={{ flex: 1 }} />
            <button className="btn btn-primary" type="submit" disabled={busy || n <= 0}>
              {v ? 'Сохранить' : 'Добавить'}
            </button>
          </div>
        </form>
      </Sheet>
      {picking && (
        <RangePicker
          start={start}
          end={end}
          edge={picking}
          today={today}
          busy={data.vacations.list.filter((x) => x.id !== v?.id)}
          onClose={() => setPicking(null)}
          onDone={(s, e) => {
            setStart(s);
            setEnd(e);
            setPicking(null);
          }}
        />
      )}
      {removing && v && (
        <Confirm
          title={`Удалить «${v.title}»?`}
          text={`${vacationDates(v, today)}, ${days(spanDays(v.start, v.end))}.`}
          action="Удалить"
          onCancel={() => setRemoving(false)}
          onConfirm={() => {
            setRemoving(false);
            run(() => api(`vacations/${v.id}`, 'DELETE'), 'Отпуск удалён');
          }}
        />
      )}
    </>
  );
}
