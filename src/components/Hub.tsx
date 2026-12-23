'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { agendaFor } from '@/lib/agenda';
import { api } from '@/lib/api';
import { handOffReceipt } from '@/lib/audio';
import { money } from '@/lib/currencies';
import { localDay, plural } from '@/lib/dates';
import { addDays } from '@/lib/recur';
import { arrangeTiles, parseHub, parseUsage, pickShortcuts, tilesForHour, type HubPrefs, type ShortcutDef } from '@/lib/hub';
import { mergeOrder, useTileDrag } from '@/lib/tileDrag';
import { CELL, gridCols, packTiles, rowsFor } from '@/lib/tileGrid';
import { haptic, leave, useDayClosed } from '@/lib/motion';
import { convert, type MoneyState } from '@/lib/money';
import { shortDate } from '@/lib/tasks';
import { timeline, leftToday, lateNow, type Row } from '@/lib/timeline';
import { temp } from '@/lib/weather';
import { plannedFor } from '@/lib/workouts';
import { cleanSec, fmtDur } from '@/lib/focus';
import { FOCUS_STEPS, focusHeat, GYM_STEPS, gymHeat, quartileSteps } from '@/lib/heat';
import { arrange } from '@/lib/nav';
import { enablePush, pushState, type PushState } from '@/lib/pushClient';
import { AiButton } from './Ai';
import { useApp } from './AppShell';
import Composer, { type ComposerStart } from './Composer';
import { InviteList } from './Family';
import { Icon } from './icons';
import Ticker from './Ticker';
import { useKitchen } from './Kitchen';
import { dayHead, WeekStrip } from './MiniCalendar';
import MonthHeat from './MonthHeat';
import { noteTitle } from './Notes';
import { useIsPhone } from './Phone';
import { useReminderActions } from './reminderActions';
import { useTaskActions } from './Tasks';
import { useWeather } from './Weather';

/**
 * Главная супер-аппа — и «Сегодня» «Дашборда»: плитки с самым важным из дел
 * и «Денег» и быстрые действия. Какие плитки, в каком порядке и какого
 * размера — шестерёнка на главной (/settings/home); действия подбираются по тому, что человек
 * чаще нажимает в эту часть дня. Нажатие на плитку — в раздел; дела можно
 * отметить прямо тут.
 */

function greeting(h: number): string {
  if (h < 5) return 'Доброй ночи';
  if (h < 12) return 'Доброе утро';
  if (h < 18) return 'Добрый день';
  return 'Добрый вечер';
}

/** Точное время до секунды; тикает само, не перерисовывая главную. */
function HubClock() {
  const [t, setT] = useState<Date | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    // Ровно на смене секунды, а не через 1000 мс от открытия — иначе часы «отстают».
    const tick = () => {
      const d = new Date();
      setT(d);
      timer = setTimeout(tick, 1000 - d.getMilliseconds() + 5);
    };
    tick();
    return () => clearTimeout(timer);
  }, []);
  if (!t) return null;
  const two = (n: number) => String(n).padStart(2, '0');
  return (
    <time className="hub-clock mono" dateTime={t.toISOString()} aria-label={`Время ${two(t.getHours())}:${two(t.getMinutes())}`}>
      {two(t.getHours())}:{two(t.getMinutes())}:{two(t.getSeconds())}
    </time>
  );
}

const NUDGE_HIDE = 'hub:pushNudgeHidden';
const NUDGE_DAYS = 7;

/**
 * Уведомления на этом устройстве выключены (в приложении с экрана «Домой» или
 * в браузере, где push есть) — небольшая плашка на главной: включить одним
 * нажатием. Крестик прячет её на неделю.
 */
function PushNudge({ toast }: { toast: (m: string) => void }) {
  const [state, setState] = useState<PushState>('loading');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    try {
      const hidden = Number(localStorage.getItem(NUDGE_HIDE) ?? 0);
      if (hidden && Date.now() - hidden < NUDGE_DAYS * 864e5) return;
    } catch {
      /* приватный режим — просто покажем */
    }
    pushState()
      .then(setState)
      .catch(() => setState('unsupported'));
  }, []);
  if (state !== 'off' && state !== 'denied') return null;

  const hide = () => {
    try {
      localStorage.setItem(NUDGE_HIDE, String(Date.now()));
    } catch {
      /* не запомним — покажем в следующий раз */
    }
    setState('loading');
  };
  const turnOn = async () => {
    setBusy(true);
    try {
      const next = await enablePush();
      setState(next);
      if (next === 'on') toast('Уведомления включены');
    } catch (e) {
      toast((e as Error).message || 'Не получилось включить уведомления.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="hub-nudge hub-push" role="status">
      <Icon name="bell" size={18} />
      <span className="hub-nudge-t">{state === 'denied' ? 'Уведомления запрещены' : 'Уведомления выключены'}</span>
      {state === 'off' ? (
        <button className="btn btn-ghost hub-nudge-go" type="button" disabled={busy} onClick={turnOn}>
          {busy ? 'Включаю…' : 'Включить'}
        </button>
      ) : (
        <Link className="btn btn-ghost hub-nudge-go" href="/settings/notify">
          Как включить
        </Link>
      )}
      <button className="icon-btn bare" type="button" aria-label="Скрыть на неделю" title="Скрыть на неделю" onClick={hide}>
        <Icon name="x" size={16} />
      </button>
    </div>
  );
}

/** Время прошло, «Сделано» не нажато — красная плашка над всем остальным. */
function LateBanner() {
  const { data, now } = useApp();
  const today = localDay(now);
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const late = lateNow(timeline(data.tasks, data.reminders, today, new Set(data.done), data.snoozed), hm);
  if (!late.length) return null;
  const names = late.slice(0, 2).join(', ') + (late.length > 2 ? ` и ещё ${late.length - 2}` : '');
  return (
    <Link className="hub-nudge hub-late" href="/tasks" role="status">
      <span className="hub-dk" aria-hidden="true">
        <Icon name="bell" size={18} />
      </span>
      {/* Телефон: красная точка и одна строка, как в макете. */}
      <span className="hub-dot hub-m" aria-hidden="true" />
      <span className="hub-nudge-t">
        <b className="hub-dk">Просрочено: {late.length}</b>
        <span className="hub-dk"> · {names}</span>
        <span className="hub-m">Просрочено: {names}</span>
      </span>
      <Icon name="arrow" size={16} />
    </Link>
  );
}

/** Данные «Денег» для плиток: раздел закрыт или не настроен — null. */
function useMoneyState(): MoneyState | null {
  const [s, setS] = useState<MoneyState | null>(null);
  useEffect(() => {
    let alive = true;
    api<MoneyState>(`money/state?month=${localDay().slice(0, 7)}`)
      .then((r) => alive && setS(r.settings ? r : null))
      .catch(() => alive && setS(null));
    return () => {
      alive = false;
    };
  }, []);
  return s;
}

let hubEntered = false;

export default function Hub() {
  // Плитки лесенкой — только при первом открытии главной за запуск, не при каждом возврате.
  const [enter, setEnter] = useState(() => {
    const first = !hubEntered;
    hubEntered = true;
    return first;
  });
  // Лесенка отыграла — класс снимаем: иначе переставленная плитка снова «всплывала» бы.
  useEffect(() => {
    if (!enter) return;
    const t = window.setTimeout(() => setEnter(false), 1400);
    return () => window.clearTimeout(t);
  }, [enter]);
  const { data, now, toast, openSearch, mutate } = useApp();
  const router = useRouter();
  const m = useMoneyState();
  const { city, w } = useWeather();
  const photo = useRef<HTMLInputElement>(null);
  const gridRef = useTileGrid();
  const [ask, setAsk] = useState('');
  const [composer, setComposer] = useState<ComposerStart | null>(null);
  const today = localDay(now);
  const dayText = now.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
  const prefs = parseHub(data.settings.hub);
  // Порядок действий считаем при открытии: нажали — сменится в следующий раз, а не под пальцем.
  const [hour] = useState(() => now.getHours());

  // Старые ссылки (в том числе из уже присланных push): /task#reminders.
  useEffect(() => {
    const hash = window.location.hash;
    if (hash === '#reminders') router.replace('/tasks');
    else if (hash === '#lists') router.replace('/lists');
  }, [router]);

  const GO: Record<string, () => void> = {
    op: () => router.push('/money?new=op'),
    receipt: () => photo.current?.click(),
    task: () => router.push('/tasks?new=1'),
    buy: () => router.push('/kitchen?tab=shopping'),
    gym: () => router.push('/workouts'),
    note: () => router.push('/notes'),
    list: () => router.push('/lists'),
    cook: () => router.push('/kitchen'),
    report: () => router.push('/money/report'),
    ops: () => router.push('/money/ops'),
  };
  // «Деньги» выключили при знакомстве — на главной их нет, даже если счета есть.
  const hasMoney = !!m && !prefs.noMoney;
  const shortcuts = pickShortcuts(prefs, parseUsage(data.settings.hub_usage), hour, hasMoney);
  const press = (s: ShortcutDef) => {
    api('hub/use', 'POST', { id: s.id, hour: new Date().getHours() }).catch(() => undefined);
    GO[s.id]();
  };

  // Утром наверху дела и тренировка, вечером — ужин и траты (выключается в настройках главной).
  const tiles = tilesForHour(arrangeTiles(prefs, hasMoney).filter((t) => !t.hidden), prefs, hour);
  // Подержать плитку и перетащить — новый порядок сохраняется. Порядок «по
  // времени суток» после этого выключаем: иначе он переставил бы всё обратно.
  const saveOrder = (visible: string[]) => {
    const all = arrangeTiles(prefs, true);
    const ids = mergeOrder(
      all.map((t) => t.id),
      visible,
    );
    const byId = new Map(all.map((t) => [t.id, t]));
    const next: HubPrefs = { ...prefs, byTime: false, tiles: ids.map((id) => ({ id, size: byId.get(id)!.size, hidden: byId.get(id)!.hidden })) };
    mutate(
      (d) => ({ ...d, settings: { ...d.settings, hub: next } }),
      () => api('settings', 'PATCH', { hub: next }),
    );
    toast(prefs.byTime ? 'Порядок плиток сохранён. Подстройка под время суток выключена' : 'Порядок плиток сохранён');
  };
  const drag = useTileDrag(gridRef, tiles.map((t) => t.id), saveOrder);
  const byTile = new Map(tiles.map((t) => [t.id, t]));
  const shown = drag.order ? drag.order.map((id) => byTile.get(id)!).filter(Boolean) : tiles;
  const tile = (id: string, wide: boolean): ReactNode => {
    switch (id) {
      case 'today':
        return <TodayTile wide={wide} />;
      case 'soon':
        return <SoonTile wide={wide} />;
      case 'shopping':
        return <ShoppingTile wide={wide} />;
      case 'gym':
        return <GymTile wide={wide} today={today} />;
      case 'gymheat':
        return <GymHeatTile today={today} />;
      case 'focusheat':
        return <FocusHeatTile today={today} />;
      case 'pinned':
        return <PinnedTile wide={wide} />;
      case 'lists':
        return <ListsTile wide={wide} />;
      case 'cook':
        return <CookTile wide={wide} />;
      case 'focus':
        return <FocusTile wide={wide} />;
    }
    if (!m) return null;
    switch (id) {
      case 'spend':
        return <SpendTile wide={wide} m={m} />;
      case 'spendheat':
        return <SpendHeatTile today={today} m={m} />;
      case 'balance':
        return <BalanceTile wide={wide} m={m} />;
      case 'budget':
        return <BudgetTile wide={wide} m={m} />;
      case 'recurring':
        return <RecurringTile wide={wide} m={m} />;
      case 'goal':
        return <GoalTile wide={wide} m={m} />;
      case 'debts':
        return <DebtsTile wide={wide} m={m} />;
      case 'rates':
        return <RatesTile wide={wide} m={m} />;
    }
    return null;
  };

  return (
    <div className={`hub${enter ? ' hub-enter' : ''}`}>
      <input
        ref={photo}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          handOffReceipt(f);
          router.push('/money');
        }}
      />
      <header className="hub-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="hub-date">
            {dayText.charAt(0).toUpperCase() + dayText.slice(1)}
            {city && w && <span className="hub-m"> · {temp(w.now.temp)}</span>}
          </div>
          {/* Компьютер: время до секунды — крупно, приветствие — для читалки экрана. Телефон: приветствие крупно, без часов. */}
          <HubClock />
          <h1 className="sr-only hide-phone">{greeting(now.getHours())}</h1>
          <h1 className="hub-hello hub-m">{greeting(now.getHours())}</h1>
        </div>
        {city && w && (
          <span className="hub-weather hub-dk" title={w.now.label}>
            <Icon name={w.now.icon} size={22} />
            <b className="display">{temp(w.now.temp)}</b>
          </span>
        )}
        <Link className="icon-btn bare hub-dk" href="/settings/home" aria-label="Настроить главную" title="Настроить главную">
          <Icon name="edit" />
        </Link>
        {/* Телефон: поиск (единственный вход в него) и круглая кнопка профиля → настройки. */}
        <button className="hub-round hub-m" type="button" aria-label="Поиск" onClick={openSearch}>
          <Icon name="search" size={20} />
        </button>
        <Link className="hub-round hub-avatar hub-m" href="/settings" aria-label="Настройки" title="Настройки">
          {(data.login ?? '').trim().charAt(0).toUpperCase() || <Icon name="settings" size={20} />}
        </Link>
      </header>

      {/* Позвали в семью — ответить можно сразу, не ища настройки. */}
      <InviteList />
      <LateBanner />
      {/* В воскресенье вечером и в понедельник — ссылка на итоги недели. */}
      {((now.getDay() === 0 && now.getHours() >= 17) || now.getDay() === 1) && (
        <Link className="hub-nudge hub-weeklink" href="/week" style={{ textDecoration: 'none', paddingRight: 12 }}>
          <Icon name="chart" size={18} />
          <span className="hub-nudge-t">Итоги недели</span>
          <Icon name="arrow" size={16} />
        </Link>
      )}
      <PushNudge toast={toast} />

      {/* На компьютере нижнего меню нет — «Записать» прямо на главной. */}
      <form
        className="hub-ask"
        onSubmit={(e) => {
          e.preventDefault();
          const t = ask.trim();
          if (t) setComposer({ text: t });
        }}
      >
        <label htmlFor="hub-ask" className="sr-only">
          Записать или спросить
        </label>
        <input id="hub-ask" className="field" placeholder="Записать или спросить… Кофе 350, завтра в 9 позвонить врачу" value={ask} onChange={(e) => setAsk(e.target.value)} />
        <button className="btn btn-ghost" type="button" aria-label="Надиктовать" onClick={() => setComposer({ voice: true })}>
          <Icon name="mic" size={20} />
        </button>
        <button className="btn btn-primary" type="submit" disabled={!ask.trim()}>
          Разобрать
        </button>
      </form>
      {composer && (
        <Composer
          start={composer}
          onClose={(saved) => {
            setComposer(null);
            if (saved) setAsk('');
          }}
          onOpenMoney={() => router.push('/money')}
        />
      )}

      <div className="hub-quick" role="group" aria-label="Быстрые действия">
        {shortcuts.map((s, i) => (
          <button key={s.id} type="button" className={`hub-sc${i === 0 ? ' main' : ''}`} data-sc={s.id} onClick={() => press(s)}>
            <span className="hub-sc-i">
              <Icon name={s.icon} size={24} />
            </span>
            {s.label}
          </button>
        ))}
      </div>

      <HubStats hasMoney={hasMoney} m={m} />

      <div className="hub-grid" ref={gridRef}>
        {shown.map((t) => (
          <div key={t.id} className={`hub-slot${t.size === 'w' ? ' wide' : ''}`} data-tid={t.id}>
            {tile(t.id, t.size === 'w')}
          </div>
        ))}
      </div>

      {/* Телефон: шестерёнка из шапки переехала вниз. */}
      <p className="hub-hint">Перетащите плитку, чтобы поменять порядок (на телефоне — сначала подержите).</p>
      <Link className="hub-cfg hub-m" href="/settings/home">
        Настроить главную
      </Link>
    </div>
  );
}

/**
 * Компьютер: ровная сетка — клетки одного размера, плитка занимает целое их
 * число (места считает src/lib/tileGrid.ts). Высоту содержимого меряем и
 * округляем до рядов. Телефон — обычная сетка в две колонки (globals.css).
 */
function useTileGrid() {
  const ref = useRef<HTMLDivElement>(null);
  const lay = useRef(() => {
    const grid = ref.current;
    if (!grid) return;
    const slots = Array.from(grid.children) as HTMLElement[];
    if (!window.matchMedia('(min-width: 861px)').matches) {
      grid.style.gridTemplateColumns = grid.style.gridAutoRows = '';
      for (const el of slots) el.style.gridArea = '';
      return;
    }
    const cols = gridCols(grid.clientWidth);
    const fs = Number(getComputedStyle(document.documentElement).getPropertyValue('--fs')) || 1;
    const cell = Math.round(CELL * Math.max(1, fs));
    const shown = slots.filter((el) => el.firstElementChild);
    // Меряем без растягивания; высоту сетки на это время держим, чтобы страница не прыгнула.
    grid.style.minHeight = `${grid.offsetHeight}px`;
    grid.style.gridTemplateColumns = `repeat(${cols}, minmax(0, 1fr))`;
    grid.style.gridAutoRows = `${cell}px`;
    grid.classList.add('measuring');
    const isWide = (el: HTMLElement) => el.classList.contains('wide') || el.dataset.tid === 'today';
    for (const el of shown) el.style.gridArea = `auto / auto / auto / span ${isWide(el) ? 2 : 1}`;
    // offsetHeight — без scale нажатия (getBoundingClientRect его учитывает).
    const boxes = shown.map((el) => ({
      w: isWide(el) ? 2 : 1,
      h: rowsFor((el.firstElementChild as HTMLElement).offsetHeight, cell),
      grow: !el.dataset.tid!.endsWith('heat'),
    }));
    packTiles(boxes, cols).forEach((p, i) => {
      shown[i].style.gridArea = `${p.row + 1} / ${p.col + 1} / span ${p.h} / span ${p.w}`;
    });
    grid.classList.remove('measuring');
    grid.style.minHeight = '';
  });
  // До отрисовки и до анимации перестановки (useTileDrag ниже меряет уже новые места).
  useLayoutEffect(() => lay.current());
  useEffect(() => {
    const grid = ref.current;
    if (!grid) return;
    let raf = 0;
    const soon = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => lay.current());
    };
    // Телефон ↔ компьютер — сразу, чтобы не мелькнула старая раскладка.
    const desk = window.matchMedia('(min-width: 861px)');
    const swap = () => lay.current();
    desk.addEventListener('change', swap);
    let width = grid.clientWidth;
    // Своя высота сетки меняется от раскладки — следим только за шириной.
    const ro = new ResizeObserver(() => {
      if (grid.clientWidth === width) return;
      width = grid.clientWidth;
      soon();
    });
    ro.observe(grid);
    // Содержимое плиток приходит и меняется само (траты, раскрытый месяц).
    const mo = new MutationObserver(soon);
    mo.observe(grid, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['open'] });
    document.fonts?.ready.then(soon).catch(() => undefined);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      desk.removeEventListener('change', swap);
      mo.disconnect();
    };
  }, []);
  return ref;
}

/** Сводка одной строкой: потрачено сегодня, дел осталось, серия тренировок. */
function HubStats({ hasMoney, m }: { hasMoney: boolean; m: MoneyState | null }) {
  const { data, now } = useApp();
  const today = localDay(now);
  const groups = timeline(data.tasks, data.reminders, today, new Set(data.done), data.snoozed);
  const left = leftToday(groups);
  const doneToday = data.done.length + data.tasksDoneToday.length;
  // Серия: дни подряд с тренировкой, считая от сегодня (сегодня ещё не было — от вчера).
  const days = new Set(data.gym.workouts.map((w) => w.day));
  let streak = 0;
  for (let d = days.has(today) ? today : addDays(today, -1); days.has(d); d = addDays(d, -1)) streak++;
  let spent: string | null = null;
  if (hasMoney && m) {
    const ids = new Set(m.ops.filter((o) => o.day === today).map((o) => o.id));
    const sum = m.month_parts.filter((p) => ids.has(p.op_id)).reduce((s, p) => s + p.base_minor, 0);
    spent = money(sum, m.settings!.base_currency, { whole: true });
  }
  return (
    <div className="hub-stats" role="group" aria-label="Сводка дня">
      {spent !== null && (
        <Link href="/money" className="hub-stat" data-k="spend">
          <span>потрачено</span>
          <b className="mono"><Ticker value={spent} /></b>
        </Link>
      )}
      <Link href="/tasks" className="hub-stat" data-k="tasks">
        <span>дел осталось</span>
        <b className="mono">
          <Ticker value={`${left}/${left + doneToday}`} />
        </b>
      </Link>
      <Link href="/workouts" className="hub-stat" data-k="gym">
        <span>серия зала</span>
        <b className="mono"><Ticker value={plural(streak, 'день', 'дня', 'дней')} /></b>
      </Link>
    </div>
  );
}

const cls = (wide: boolean, extra = '') => `hub-tile${wide ? ' wide' : ''}${extra}`;

/** Подпись плитки — заголовок: диктор прыгает по плиткам клавишей H. */
function Lbl({ icon, tone, children }: { icon: string; tone?: 'blue' | 'warm'; children: ReactNode }) {
  return (
    <>
      <span className={`hub-ico${tone ? ` ${tone}` : ''}`} aria-hidden="true">
        <Icon name={icon} size={16} />
      </span>
      <h2 className="hub-h">{children}</h2>
    </>
  );
}

function TodayTile({ wide }: { wide: boolean }) {
  const { data, now, toast } = useApp();
  const phone = useIsPhone();
  const today = localDay(now);
  const [picked, setPicked] = useState<string | null>(null);
  const [summary, setSummary] = useState<{ day: string; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const day = picked ?? today;
  const doneSet = new Set(data.done);
  const dots = (d: string) => agendaFor(d, data.reminders, today, doneSet);
  const groups = timeline(data.tasks, data.reminders, today, doneSet, data.snoozed);
  const left = leftToday(groups);
  const rowsOf = (id: string) => groups.find((g) => g.id === id)?.rows ?? [];
  // На день — просроченное, план дня и напоминания сегодня. «Входящие» сюда
  // не лезут: их разбирают в «Делах» (кнопкой «На сегодня»).
  const rows: Row[] = [...rowsOf('overdue'), ...rowsOf('plan'), ...rowsOf('today')].filter((r) => (r.kind === 'rem' ? !r.occ.done : !r.task.done_at));
  const inbox = rowsOf('inbox').length;
  const someday = rowsOf('someday').length;
  const shown = rows.slice(0, phone || !wide ? 3 : 4);
  const more = rows.length - shown.length;
  const doneToday = data.done.length + data.tasksDoneToday.length;
  const total = left + doneToday;
  const tasks = useTaskActions();
  const rem = useReminderActions();
  const other = day === today ? [] : dots(day);
  // Тренировка по шаблону на сегодня, ещё не начатая, — тоже дело дня.
  const planned = plannedFor(data.gym.templates, today);
  const plan = planned && !data.gym.workouts.some((w) => w.day === today) ? planned : null;
  const text = summary?.day === day ? summary.text : null;
  const box = useRef<HTMLElement>(null);
  useDayClosed(left, total, () => box.current);

  const makeSummary = async () => {
    setBusy(true);
    try {
      const r = await api<{ text: string }>('ai/summary', 'POST', { today, day });
      setSummary({ day, text: r.text });
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section ref={box} className={cls(wide, ' today')} aria-label="Сегодня">
      <Link className="hub-lbl" href="/tasks">
        <Lbl icon="tasks" tone="blue">
          {day === today ? (
            <>
              <span className="hub-dk">Сегодня</span>
              <span className="hub-m">Дела на сегодня</span>
            </>
          ) : (
            dayHead(day, today)
          )}
        </Lbl>
        <span className="hub-dk" style={{ marginLeft: 'auto' }}>
          {day !== today ? '' : left ? `осталось ${left}` : doneToday ? 'всё сделано' : ''}
        </span>
        {day === today && total > 0 && (
          <span className="hub-m hub-cnt">
            {doneToday} из {total}
          </span>
        )}
      </Link>
      <div className="hub-week">
        <WeekStrip key="week" sel={day} today={today} onPick={(d) => setPicked(d === today ? null : d)} dots={dots} />
      </div>
      {day === today ? (
        <>
          {!shown.length && <p className="hub-sub" style={{ margin: '6px 0 0' }}>{inbox + someday ? 'План на сегодня пуст.' : 'На сегодня дел нет. Нажмите «+» внизу, чтобы записать.'}</p>}
          {shown.map((r) => {
            const title = r.kind === 'task' ? r.task.title : r.occ.reminder.title;
            const note = r.kind === 'task' ? r.task.note : r.occ.reminder.note;
            const listId = r.kind === 'task' ? r.task.checklist_id : r.occ.reminder.checklist_id;
            const sub = listId ? data.items.filter((i) => i.checklist_id === listId) : [];
            const meta = [sub.length ? `подзадачи ${sub.filter((i) => i.done).length} из ${sub.length}` : null, note ? note.split('\n')[0] : null].filter(Boolean).join(' · ');
            const id = r.kind === 'task' ? r.task.id : r.occ.reminder.id;
            return (
              <div key={r.key} className="hub-task">
                <button
                  type="button"
                  className="hub-box"
                  aria-label={`Сделано: ${title}`}
                  onClick={(e) => {
                    haptic();
                    leave(e.currentTarget.closest('.hub-task'), () => (r.kind === 'task' ? tasks.complete(r.task) : rem.done(r.occ.reminder, r.occ.slot, true)));
                  }}
                />
                <Link className="hub-tt" href={r.kind === 'task' ? `/tasks?tab=tasks&open=${id}` : `/tasks?tab=rem&edit=${id}`}>
                  <b>{title}</b>
                  {meta && <small>{meta}</small>}
                </Link>
                {r.kind === 'rem' && <span className="hub-when">{r.date < today ? 'просрочено' : r.time}</span>}
              </div>
            );
          })}
          {plan && (
            <div className="hub-task">
              <span className="hub-box" aria-hidden="true" style={{ borderStyle: 'dashed' }} />
              <Link className="hub-tt" href="/workouts">
                <b>Тренировка: {plan.title}</b>
                <small>по плану на сегодня</small>
              </Link>
              <Link className="btn btn-ghost hub-nudge-go" href="/workouts">
                Начать
              </Link>
            </div>
          )}
          {more > 0 && (
            <Link className="hub-more" href="/tasks">
              Ещё {plural(more, 'дело', 'дела', 'дел')}
            </Link>
          )}
          {inbox + someday > 0 && rowsOf('plan').length === 0 && (
            <Link className="hub-more" href="/tasks?tab=tasks">
              {inbox ? `Во «Входящих» ${plural(inbox, 'дело', 'дела', 'дел')}` : `В «Когда-нибудь» ${plural(someday, 'дело', 'дела', 'дел')}`} — выбрать на сегодня
            </Link>
          )}
        </>
      ) : other.length === 0 ? (
        <p className="hub-sub" style={{ margin: '6px 0 0' }}>Ничего не запланировано.</p>
      ) : (
        other.slice(0, 5).map((i) => (
          <Link key={i.key} href={`/tasks?edit=${i.id}`} className="hub-task hub-tt" style={{ textDecoration: 'none' }}>
            <b style={{ flex: 1 }}>{i.title}</b>
            {i.time && <span className="hub-when">{i.time}</span>}
          </Link>
        ))
      )}
      {day === today && total > 0 && (
        <span className="bar hub-m hub-pbar" aria-hidden="true">
          <i style={{ width: `${Math.round((doneToday / total) * 100)}%` }} />
        </span>
      )}
      {data.ai &&
        (text ? (
          <p className="hub-summary">{text}</p>
        ) : (
          <AiButton busy={busy} onClick={makeSummary} style={{ marginTop: 8, alignSelf: 'flex-start' }}>
            {day === today ? 'Сводка дня' : 'Сводка на этот день'}
          </AiButton>
        ))}
    </section>
  );
}

/** Ближайшие разовые напоминания со сроком — после сегодняшнего дня. */
function SoonTile({ wide }: { wide: boolean }) {
  const { data, now } = useApp();
  const today = localDay(now);
  const soon = data.reminders
    .filter((r) => r.rule.kind === 'once' && r.rule.date > today && !r.last_done)
    .map((r) => ({ r, date: (r.rule as { date: string }).date }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.r.times[0].localeCompare(b.r.times[0]))
    .slice(0, wide ? 4 : 2);
  if (!soon.length) return null;
  return (
    <Link className={cls(wide)} href="/tasks">
      <span className="hub-lbl">
        <Lbl icon="calendar" tone="blue">
          Сроки
        </Lbl>
      </span>
      {soon.map(({ r, date }) => (
        <span key={r.id} className="hub-li">
          <b>{r.title}</b>
          <small>
            {shortDate(date, today)}
            {date.slice(0, 4) !== today.slice(0, 4) ? ` ${date.slice(0, 4)}` : ''} · {r.times[0]}
          </small>
        </span>
      ))}
    </Link>
  );
}

function ShoppingTile({ wide }: { wide: boolean }) {
  const { data } = useApp();
  const items = data.items.filter((i) => i.checklist_id === data.kitchen.shopping_id && !i.done);
  const n = wide ? 6 : 3;
  return (
    <Link className={cls(wide, ' t-kitchen shop')} href="/kitchen?tab=shopping">
      <span className="hub-lbl">
        <Lbl icon="cart" tone="blue">
          Купить
        </Lbl>
      </span>
      <span className="hub-big">{items.length || '—'}</span>
      <span className="hub-sub">{items.length ? items.slice(0, n).map((i) => i.title).join(', ') + (items.length > n ? ` и ещё ${items.length - n}` : '') : 'список пуст'}</span>
    </Link>
  );
}

function GymTile({ wide, today }: { wide: boolean; today: string }) {
  const { data } = useApp();
  const ws = data.gym.workouts;
  const todays = ws.find((w) => w.day === today);
  const planned = plannedFor(data.gym.templates, today);
  const weekAgo = new Date(Date.parse(`${today}T12:00:00`) - 6 * 864e5).toISOString().slice(0, 10);
  const week = ws.filter((w) => w.day >= weekAgo).length;
  const last = [...ws].sort((a, b) => (a.day < b.day ? 1 : -1))[0];
  const big = todays ? todays.title : planned ? planned.title : week ? plural(week, 'раз', 'раза', 'раз') : '—';
  const sub = todays
    ? todays.finished_at
      ? 'сегодня, завершена'
      : 'сегодня, идёт'
    : planned
      ? 'по плану на сегодня'
      : week
        ? 'за неделю'
        : last
          ? `последняя ${new Date(`${last.day}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}`
          : 'ещё не было';
  return (
    <Link className={cls(wide, ' t-gym')} href={todays && !todays.finished_at ? `/workouts?open=${todays.id}` : '/workouts'}>
      <span className="hub-lbl">
        <Lbl icon="dumbbell" tone="blue">
          Тренировки
        </Lbl>
      </span>
      <span className="hub-big small">{big}</span>
      <span className="hub-sub">{sub}</span>
    </Link>
  );
}

/** «Фокус»: идёт ли сессия (с её временем), иначе чистые часы сегодня и за неделю. Раздел выключен — плитки нет. */
function FocusTile({ wide }: { wide: boolean }) {
  const { data, now } = useApp();
  const f = data.focus;
  if (!f || !arrange(data.settings.nav).visible.some((s) => s.href === '/focus')) return null;
  const r = f.running;
  // Меньше минуты — как ничего: «0 мин» на плитке выглядит сломанным.
  const todaySec = f.today_sec >= 60 ? f.today_sec : 0;
  const weekSec = f.week_sec >= 60 ? f.week_sec : 0;
  const big = r ? fmtDur(cleanSec({ ...r, ended_at: null }, now.getTime())) : todaySec ? fmtDur(todaySec) : weekSec ? fmtDur(weekSec) : 'Начать';
  const sub = r
    ? `${r.paused_at ? 'на паузе' : 'идёт'}${r.topic ? ` · ${r.topic}` : ''}`
    : todaySec
      ? `сегодня · за неделю ${fmtDur(weekSec)}`
      : weekSec
        ? 'за неделю'
        : f.open_questions
          ? `не понимаю — ${f.open_questions}`
          : 'сессия чистого времени';
  return (
    <Link className={cls(wide)} href="/focus">
      <span className="hub-lbl">
        <Lbl icon="timer" tone="blue">
          Фокус
        </Lbl>
      </span>
      <span className="hub-big small">{big}</span>
      <span className="hub-sub">{sub}</span>
    </Link>
  );
}

/** Месяц тренировок квадратиками. Раздел выключен или тренировок ещё не было — плитки нет. */
function GymHeatTile({ today }: { today: string }) {
  const { data } = useApp();
  const ws = data.gym.workouts;
  const days = useMemo(() => gymHeat(ws), [ws]);
  if (!days.size || !arrange(data.settings.nav).visible.some((s) => s.href === '/workouts')) return null;
  return (
    <MonthHeat
      tile
      id="hub-gym-heat"
      title="Тренировки"
      icon="dumbbell"
      href="/workouts?tab=progress"
      color="var(--sec-gym)"
      days={days}
      steps={GYM_STEPS}
      today={today}
      fmt={(n) => plural(n, 'подход', 'подхода', 'подходов')}
    />
  );
}

/** То же для «Фокуса»: чистое время по дням. */
function FocusHeatTile({ today }: { today: string }) {
  const { data, now } = useApp();
  const f = data.focus;
  if (!f || !arrange(data.settings.nav).visible.some((s) => s.href === '/focus')) return null;
  const r = f.running;
  // days и day может не быть в ответе, сохранённом без сети прежней версией.
  const days = focusHeat(f.days ?? [], r?.day ? { day: r.day, sec: cleanSec({ ...r, ended_at: null }, now.getTime()) } : null);
  if (!days.size) return null;
  return <MonthHeat tile id="hub-focus-heat" title="Фокус" icon="timer" href="/focus" color="var(--sec-focus)" days={days} steps={FOCUS_STEPS} today={today} fmt={fmtDur} />;
}

function PinnedTile({ wide }: { wide: boolean }) {
  const { data } = useApp();
  const pinned = data.notes.filter((n) => n.pinned);
  if (!pinned.length) return null;
  return (
    <Link className={cls(wide, ' warm')} href={pinned.length === 1 ? `/notes?open=${pinned[0].id}` : '/notes'}>
      <span className="hub-lbl">
        <Lbl icon="pin" tone="warm">
          {pinned.length === 1 ? 'Закреплено' : `Закреплено · ${pinned.length}`}
        </Lbl>
      </span>
      {pinned.slice(0, wide ? 3 : 2).map((n) => (
        <span key={n.id} className="hub-li">
          <b>{noteTitle(n)}</b>
          <small>{(n.title.trim() ? n.body : n.body.split('\n').slice(1).join(' ')).replace(/\s+/g, ' ').slice(0, 120)}</small>
        </span>
      ))}
    </Link>
  );
}

/** Начатые чек-листы (кроме покупок). */
function ListsTile({ wide }: { wide: boolean }) {
  const { data, setOpenList } = useApp();
  const router = useRouter();
  const lists = data.checklists
    .filter((c) => c.kind !== 'shopping')
    .map((c) => {
      const items = data.items.filter((i) => i.checklist_id === c.id);
      return { c, got: items.filter((i) => i.done).length, total: items.length };
    })
    .filter((x) => x.total > 0 && x.got < x.total)
    .sort((a, b) => b.got / b.total - a.got / a.total)
    .slice(0, wide ? 3 : 2);
  if (!lists.length) return null;
  return (
    <section className={cls(wide)} aria-label="Чек-листы">
      <Link className="hub-lbl" href="/lists">
        <Lbl icon="list" tone="blue">
          Чек-листы
        </Lbl>
      </Link>
      {lists.map(({ c, got, total }) => (
        <button
          key={c.id}
          type="button"
          className="hub-li hub-li-btn"
          onClick={() => {
            setOpenList(c.id);
            router.push('/lists');
          }}
        >
          <b>{c.title}</b>
          <small>
            {got} из {total}
          </small>
          <span className="bar" aria-hidden="true">
            <i style={{ width: `${(got / total) * 100}%` }} />
          </span>
        </button>
      ))}
    </section>
  );
}

/** Рецепты, для которых всё (или почти всё) есть дома. */
function CookTile({ wide }: { wide: boolean }) {
  const { k, matchOf } = useKitchen();
  const ok = k.recipes
    .map((r) => ({ r, m: matchOf(r) }))
    .filter((x) => x.m.missing.length <= 1)
    .sort((a, b) => a.m.missing.length - b.m.missing.length)
    .slice(0, wide ? 3 : 2);
  return (
    <Link className={cls(wide, ' t-kitchen')} href="/kitchen">
      <span className="hub-lbl">
        <Lbl icon="pot" tone="blue">
          Что приготовить
        </Lbl>
      </span>
      {ok.length ? (
        ok.map(({ r, m }) => (
          <span key={r.id} className="hub-li">
            <b>{r.title}</b>
            <small>{m.missing.length ? 'не хватает одного' : 'всё есть'}</small>
          </span>
        ))
      ) : (
        <span className="hub-sub">{k.recipes.length ? 'из того, что дома, пока ничего' : 'рецептов пока нет'}</span>
      )}
    </Link>
  );
}

const rateOf = (m: MoneyState) => (c: string) => (c === 'RUB' ? 1 : (m.rates[c] ?? m.user_rates[c]));

function SpendTile({ wide, m }: { wide: boolean; m: MoneyState }) {
  const base = m.settings!.base_currency;
  const spend = m.month_parts.reduce((s, p) => s + p.base_minor, 0);
  const prev = m.prev_spend.mine + m.prev_spend.family;
  const delta = prev > 0 ? Math.round(((spend - prev) / prev) * 100) : null;
  // На компьютере места больше — три главные категории.
  const byCat = new Map<string | null, number>();
  for (const p of m.month_parts) byCat.set(p.category_id, (byCat.get(p.category_id) ?? 0) + p.base_minor);
  const top = [...byCat].sort((a, b) => b[1] - a[1]).slice(0, 3);
  return (
    <Link className={cls(wide, ' t-money')} href="/money/report">
      <span className="hub-lbl">
        <Lbl icon="chart">Траты месяца</Lbl>
      </span>
      <span className="hub-big"><Ticker value={money(spend, base, { whole: true })} /></span>
      <span className="hub-sub">{delta === null ? 'за этот месяц' : delta === 0 ? 'как в прошлом месяце' : `на ${Math.abs(delta)}% ${delta < 0 ? 'меньше' : 'больше'}, чем в прошлом`}</span>
      {top.length > 0 && (
        <span className="hub-desk">
          {top.map(([id, sum]) => (
            <span key={id ?? '-'} className="hub-cat">
              <span>
                <b>{m.categories.find((c) => c.id === id)?.name ?? 'Без категории'}</b>
                <small className="mono">{money(sum, base, { whole: true })}</small>
              </span>
              <span className="bar">
                <i style={{ width: `${Math.max(2, Math.round((sum / top[0][1]) * 100))}%` }} />
              </span>
            </span>
          ))}
        </span>
      )}
    </Link>
  );
}

/** Месяц трат квадратиками — в основной валюте, своё и семейное вместе, как «Траты месяца». Трат ещё не было — плитки нет. */
function SpendHeatTile({ today, m }: { today: string; m: MoneyState }) {
  const [days, setDays] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ days: { day: string; spend: number }[] }>(`money/report/days?day=${today}&scope=all`)
      .then((r) => alive && setDays(new Map(r.days.map((x) => [x.day, x.spend]))))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [today, m]);
  const steps = useMemo(() => quartileSteps(days ?? new Map()), [days]);
  if (!days?.size) return null;
  const base = m.settings!.base_currency;
  return (
    <MonthHeat
      tile
      id="hub-spend-heat"
      title="Траты"
      icon="wallet"
      href="/money/report"
      color="var(--sec-money)"
      days={days}
      steps={steps}
      today={today}
      fmt={(v) => money(v, base, { whole: true })}
      activeLabel="С тратами"
      bestLabel="Больше всего"
    />
  );
}

function BalanceTile({ wide, m }: { wide: boolean; m: MoneyState }) {
  const base = m.settings!.base_currency;
  const toBase = (minor: number, c: string) => convert(minor, c, base, rateOf(m)) ?? 0;
  const live = m.accounts.filter((a) => !a.archived);
  const total = live.reduce((s, a) => s + toBase(a.balance_minor, a.currency), 0);
  const foreign = live.filter((a) => a.currency !== base && a.balance_minor > 0);
  return (
    <Link className={cls(wide, ' t-money')} href="/money/accounts">
      <span className="hub-lbl">
        <Lbl icon="wallet">На счетах</Lbl>
      </span>
      <span className="hub-big"><Ticker value={money(total, base, { whole: true })} /></span>
      {foreign.length > 0 && <span className="hub-sub hub-phone">в т.ч. {foreign.slice(0, 2).map((a) => money(a.balance_minor, a.currency, { whole: true })).join(' и ')}</span>}
      {/* На компьютере — счета списком. */}
      <span className="hub-desk">
        {live.slice(0, 4).map((a) => (
          <span key={a.id} className="hub-cat">
            <span>
              <b>{a.name}</b>
              <small className="mono">{money(a.balance_minor, a.currency, { whole: true })}</small>
            </span>
          </span>
        ))}
      </span>
    </Link>
  );
}

/** Бюджет, который ближе всех к пределу (с половины лимита). */
function BudgetTile({ wide, m }: { wide: boolean; m: MoneyState }) {
  const base = m.settings!.base_currency;
  const spentBy = new Map<string | null, number>();
  for (const p of m.month_parts) spentBy.set(p.category_id, (spentBy.get(p.category_id) ?? 0) + p.base_minor);
  const budget = m.budgets
    .map((b) => ({ ...b, spent: spentBy.get(b.category_id) ?? 0, name: m.categories.find((c) => c.id === b.category_id)?.name ?? '' }))
    .filter((b) => b.spent / b.limit_minor >= 0.5)
    .sort((a, b) => b.spent / b.limit_minor - a.spent / a.limit_minor)[0];
  if (!budget) return null;
  const hot = budget.spent >= budget.limit_minor * 0.9;
  const over = budget.spent >= budget.limit_minor;
  return (
    <Link className={cls(wide)} href="/money/report#budgets">
      <span className="hub-lbl">
        <Lbl icon="flag" tone={hot ? 'warm' : undefined}>
          {budget.name}
        </Lbl>
      </span>
      <span className="hub-big small"><Ticker value={over ? `+${money(budget.spent - budget.limit_minor, base, { whole: true })}` : money(budget.limit_minor - budget.spent, base, { whole: true })} /></span>
      <span className="hub-sub">{over ? 'сверх бюджета' : 'осталось до конца месяца'}</span>
      <span className={`bar${hot ? ' warm' : ''}`} style={{ marginTop: 'auto' }}>
        <i style={{ width: `${Math.min(100, Math.round((budget.spent / budget.limit_minor) * 100))}%` }} />
      </span>
    </Link>
  );
}

function RecurringTile({ wide, m }: { wide: boolean; m: MoneyState }) {
  const soon = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
  const upcoming = m.recurring.filter((r) => r.active && r.next_day <= soon).slice(0, wide ? 4 : 2);
  if (!upcoming.length) return null;
  return (
    <Link className={cls(wide)} href="/money/recurring">
      <span className="hub-lbl">
        <Lbl icon="repeat">Платежи скоро</Lbl>
      </span>
      {upcoming.map((r) => (
        <span key={r.id} className="hub-li">
          <b>{r.payee}</b>
          <small>
            {new Date(`${r.next_day}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })} · {money(r.amount_minor, r.currency, { whole: true })}
          </small>
        </span>
      ))}
    </Link>
  );
}

function GoalTile({ wide, m }: { wide: boolean; m: MoneyState }) {
  const g = m.goals[0];
  if (!g) return null;
  const acc = g.account_id ? m.accounts.find((a) => a.id === g.account_id) : null;
  const have = acc ? (convert(Math.max(0, acc.balance_minor), acc.currency, g.currency, rateOf(m)) ?? 0) : g.saved_minor;
  const share = g.target_minor ? Math.min(1, have / g.target_minor) : 0;
  return (
    <Link className={cls(wide, ' t-money')} href="/money/goals" style={{ minHeight: 0 }}>
      <span className="hub-lbl">
        <Lbl icon="flag">Цель: {g.name}</Lbl>
        {wide && (
          <span className="mono" style={{ marginLeft: 'auto', color: 'var(--ink)' }}>
            {money(have, g.currency, { whole: true })} / {money(g.target_minor, g.currency, { whole: true })}
          </span>
        )}
      </span>
      {!wide && <span className="hub-big small"><Ticker value={`${Math.round(share * 100)}%`} /></span>}
      <span className="bar" style={{ marginTop: 8 }}>
        <i style={{ width: `${Math.max(2, Math.round(share * 100))}%` }} />
      </span>
    </Link>
  );
}

function DebtsTile({ wide, m }: { wide: boolean; m: MoneyState }) {
  const open = m.debts.filter((d) => !d.closed && d.amount_minor > d.paid_minor);
  if (!open.length) return null;
  return (
    <Link className={cls(wide)} href="/money/debts">
      <span className="hub-lbl">
        <Lbl icon="users">Долги</Lbl>
      </span>
      {open.slice(0, wide ? 4 : 2).map((d) => (
        <span key={d.id} className="hub-li">
          <b>{d.person}</b>
          <small>
            {d.direction === 'lent' ? 'должен вам' : 'вы должны'} · {money(d.amount_minor - d.paid_minor, d.currency, { whole: true })}
          </small>
        </span>
      ))}
    </Link>
  );
}

function RatesTile({ wide, m }: { wide: boolean; m: MoneyState }) {
  const base = m.settings!.base_currency;
  const cur = m.settings!.currencies.filter((c) => c !== base && m.rates[c]).slice(0, wide ? 4 : 3);
  if (!cur.length || base !== 'RUB') return null;
  return (
    // Отдельного экрана курсов нет — плитка только показывает.
    <section className={cls(wide)} aria-label="Курсы ЦБ">
      <span className="hub-lbl">
        <Lbl icon="exchange">Курсы ЦБ</Lbl>
      </span>
      {cur.map((c) => (
        <span key={c} className="hub-li">
          <b className="mono">
            {c} · {m.rates[c].toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽
          </b>
        </span>
      ))}
      {m.rates_day && <span className="hub-sub">на {new Date(`${m.rates_day}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</span>}
    </section>
  );
}
