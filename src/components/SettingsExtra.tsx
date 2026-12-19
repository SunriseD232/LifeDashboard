'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { countryName } from '@/lib/holidays';
import { parseHub } from '@/lib/hub';
import { quietOf, reviewAt } from '@/lib/quiet';
import { arrange, MONEY_HREF, type NavPref } from '@/lib/nav';
import { useTileDrag } from '@/lib/tileDrag';
import { useApp } from './AppShell';
import { Icon } from './icons';

/**
 * Разделы меню: порядок стрелками, «Скрыть» — убрать из меню. Главная всегда
 * первая. «Деньги» стоят в том же списке (своё место в порядке), но
 * скрываются через настройки главной (hub.noMoney) — так было всегда.
 */
export function NavEditor() {
  const { data, mutate } = useApp();
  const nav = arrange(data.settings.nav);
  const hub = parseHub(data.settings.hub);
  type Row = { href: string; label: string; icon: string; hidden: boolean; money?: boolean };
  const rows: Row[] = [...nav.all];
  rows.splice(nav.moneyAll, 0, { href: MONEY_HREF, label: 'Деньги', icon: 'wallet', hidden: hub.noMoney, money: true });

  const save = (next: NavPref[] | null) =>
    mutate(
      (d) => ({ ...d, settings: { ...d.settings, nav: next } }),
      () => api('settings', 'PATCH', { nav: next }),
    );
  const toPref = (list: Row[]): NavPref[] => list.map((s) => (s.money ? { href: s.href } : { href: s.href, hidden: s.hidden }));
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    save(toPref(next));
  };
  const moneyKeys = ['op', 'receipt', 'report', 'ops'];
  const setMoney = (on: boolean) => {
    const next = { ...hub, noMoney: !on, off: on ? hub.off.filter((x) => !moneyKeys.includes(x)) : [...new Set([...hub.off, ...moneyKeys])] };
    mutate(
      (d) => ({ ...d, settings: { ...d.settings, hub: next } }),
      () => api('settings', 'PATCH', { hub: next }),
    );
  };
  // Подержать строку ~0,4 с и перетащить (как плитки на главной); стрелки — для точного шага и для клавиатуры.
  const listRef = useRef<HTMLOListElement>(null);
  const drag = useTileDrag(
    listRef,
    rows.map((r) => r.href),
    (order) => save(toPref(order.map((h) => rows.find((r) => r.href === h)!).filter(Boolean))),
  );
  const shown = drag.order ? drag.order.map((h) => rows.find((r) => r.href === h)!).filter(Boolean) : rows;
  const toggle = (i: number) => {
    if (rows[i].money) return setMoney(rows[i].hidden);
    const next = rows.map((s, j) => (j === i ? { ...s, hidden: !s.hidden } : s));
    if (next.every((s) => s.hidden || s.money)) return;
    save(toPref(next));
  };

  return (
    <section className="card" aria-labelledby="set-nav">
      <h2 className="card-title display" id="set-nav">
        <Icon name="list" />
        Разделы меню
      </h2>
      <p style={{ margin: 0, fontSize: 'calc(14px * var(--fs))', color: 'var(--muted)' }}>Подержите строку и перетащите — или стрелками. Тот же порядок — в меню «☰» на телефоне.</p>
      <ol ref={listRef} className="nav-edit-list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {shown.map((s) => {
          const i = rows.indexOf(s);
          return (
          <li key={s.href} className="nav-edit" data-tid={s.href} data-hidden={s.hidden || undefined}>
            <span className="nav-grip" aria-hidden="true">
              <Icon name="menu" size={16} />
            </span>
            <Icon name={s.icon} size={18} />
            <span style={{ flex: 1, minWidth: 0 }}>
              {s.label}
              {s.hidden && <span style={{ marginLeft: 8, fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>скрыт</span>}
            </span>
            <button className="icon-btn bare" type="button" aria-label={`${s.label} выше`} disabled={i === 0} onClick={() => move(i, -1)}>
              <Icon name="up" size={18} />
            </button>
            <button className="icon-btn bare" type="button" aria-label={`${s.label} ниже`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
              <Icon name="down" size={18} />
            </button>
            <button className="btn btn-ghost" type="button" style={{ minHeight: 36, padding: '4px 10px', fontSize: 'calc(13px * var(--fs))' }} aria-pressed={!s.hidden} onClick={() => toggle(i)}>
              {s.hidden ? 'Показать' : 'Скрыть'}
            </button>
          </li>
          );
        })}
      </ol>
      {nav.custom && (
        <button className="btn btn-ghost" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => save(null)}>
          <Icon name="reset" size={16} />
          Как было
        </button>
      )}
    </section>
  );
}

/**
 * Ссылка для виджетов на телефоне (Scriptable): дела коротко и последние
 * операции. В базе — только хэш, поэтому ссылка видна один раз, сразу после
 * создания; потеряли — перевыпустите.
 */
export function WidgetCard() {
  const { toast } = useApp();
  const [st, setSt] = useState<{ on: boolean; created_at: string | null; last_used: string | null } | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<{ on: boolean; created_at: string | null; last_used: string | null }>('widget').then(setSt);
  useEffect(() => {
    load().catch(() => setSt(null));
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const create = () =>
    run(async () => {
      const { token } = await api<{ token: string }>('widget', 'POST');
      setUrl(`${window.location.origin}/task/api/widget-feed/${token}.json`);
    });
  const off = () =>
    run(async () => {
      await api('widget', 'DELETE');
      setUrl(null);
    });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url ?? '');
      toast('Ссылка скопирована');
    } catch {
      toast('Не получилось скопировать — выделите ссылку вручную');
    }
  };
  const when = (utc: string) => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const muted = { margin: 0, fontSize: 'calc(14px * var(--fs))', color: 'var(--muted)' } as const;

  if (!st) return null;
  return (
    <section className="card" aria-labelledby="set-widget">
      <h2 className="card-title display" id="set-widget">
        <Icon name="monitor" />
        Ссылка для виджета
      </h2>
      <p style={muted}>Дела на сегодня и последние операции по счетам на экране «Домой» iPhone или Android. Только чтение: по ссылке ничего не изменить.</p>
      {url ? (
        <>
          <input className="field mono" readOnly value={url} aria-label="Ссылка для виджетов" onFocus={(e) => e.target.select()} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" type="button" onClick={copy}>
              Скопировать
            </button>
          </div>
          <p style={muted}>Ссылка видна только сейчас: вставьте её в виджет. Она как пароль к делам и тратам — не пересылайте её. Потеряли или утекла — перевыпустите.</p>
        </>
      ) : (
        st.on && (
          <p style={muted}>
            Ссылка создана {st.created_at ? when(st.created_at) : ''}
            {st.last_used ? `, виджет заходил ${when(st.last_used)}` : ', виджет ещё не заходил'}. Показать её снова нельзя — только перевыпустить.
          </p>
        )
      )}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!st.on ? (
          <button className="btn btn-primary" type="button" disabled={busy} style={{ alignSelf: 'flex-start' }} onClick={create}>
            Получить ссылку
          </button>
        ) : (
          <>
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => window.confirm('Старая ссылка перестанет работать — в виджет нужно будет вставить новую. Перевыпустить?') && create()}>
              <Icon name="reset" size={16} />
              Перевыпустить
            </button>
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={off}>
              Отключить
            </button>
          </>
        )}
      </div>
    </section>
  );
}

/** Ссылка-подписка на календарь: дела со сроком и напоминания на 60 дней вперёд. */
export function CalendarCard() {
  const { data, reload, toast } = useApp();
  const token = data.settings.calendar_token;
  const [busy, setBusy] = useState(false);
  const https = typeof window !== 'undefined' && token ? `${window.location.origin}/task/api/calendar/${token}.ics` : '';
  const webcal = https.replace(/^https?:/, 'webcal:');

  const set = async (on: boolean) => {
    setBusy(true);
    try {
      await api('settings', 'PATCH', { calendar: on });
      await reload();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(https);
      toast('Ссылка скопирована');
    } catch {
      toast('Не получилось скопировать — выделите ссылку вручную');
    }
  };

  return (
    <section className="card" aria-labelledby="set-cal">
      <h2 className="card-title display" id="set-cal">
        <Icon name="calendar" />
        Календарь
      </h2>
      <p style={{ margin: 0, fontSize: 'calc(14px * var(--fs))', color: 'var(--muted)' }}>
        Дела со сроком и напоминания появятся в Календаре iPhone, Google или Outlook и будут обновляться сами. Правки — здесь, в LifeDashboard.
      </p>
      {!token ? (
        <button className="btn btn-primary" type="button" disabled={busy} style={{ alignSelf: 'flex-start' }} onClick={() => set(true)}>
          <Icon name="calendar" size={18} />
          Получить ссылку
        </button>
      ) : (
        <>
          <input className="field mono" readOnly value={https} aria-label="Ссылка на календарь" onFocus={(e) => e.target.select()} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a className="btn btn-primary" href={webcal}>
              Добавить на iPhone / Mac
            </a>
            <button className="btn btn-ghost" type="button" onClick={copy}>
              Скопировать
            </button>
          </div>
          <details>
            <summary style={{ cursor: 'pointer', fontSize: 'calc(14px * var(--fs))', color: 'var(--muted)', minHeight: 28 }}>Google Календарь и другое</summary>
            <p style={{ margin: '6px 0 0', fontSize: 'calc(14px * var(--fs))', lineHeight: 1.5 }}>
              Google: calendar.google.com → «Другие календари» → «+» → «Добавить по URL» → вставьте ссылку. Google обновляет такие календари раз в несколько часов.
              <br />
              Ссылка — как пароль к расписанию: не пересылайте её. Если утекла — перевыпустите.
            </p>
          </details>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => set(true)}>
              <Icon name="reset" size={16} />
              Перевыпустить
            </button>
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => set(false)}>
              Отключить
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * Праздники на календарях (задачи, главная, отпуска): включить и выбрать
 * страну. Страна помнится и при выключенных праздниках.
 */
export function HolidaysCard() {
  const { data, mutate } = useApp();
  const on = data.settings.holidays_on ?? true;
  const country = data.settings.holiday_country ?? 'RU';
  const [codes, setCodes] = useState<string[]>([country]);
  useEffect(() => {
    api<{ countries: string[] }>('holidays/countries')
      .then((r) => setCodes(r.countries))
      .catch(() => undefined);
  }, []);
  // Свои вперёд, дальше по алфавиту по-русски.
  const top = ['RU', 'BY', 'KZ'];
  const options = [...new Set([country, ...codes])]
    .map((code) => ({ code, name: countryName(code) }))
    .sort((a, b) => (top.includes(a.code) ? top.indexOf(a.code) : 99) - (top.includes(b.code) ? top.indexOf(b.code) : 99) || a.name.localeCompare(b.name, 'ru'));
  const set = (patch: { holidays_on?: boolean; holiday_country?: string }) =>
    mutate(
      (d) => ({ ...d, settings: { ...d.settings, ...patch } }),
      () => api('settings', 'PATCH', patch),
    );

  return (
    <section className="card" aria-labelledby="set-holidays" id="set-holidays">
      <h2 className="card-title display">
        <Icon name="sun" />
        Праздники
      </h2>
      <label className="check" style={{ padding: 0 }}>
        <input type="checkbox" checked={on} onChange={(e) => set({ holidays_on: e.target.checked })} />
        <span className="check-text">Показывать праздники и выходные на календарях</span>
      </label>
      <div className="fld" style={{ maxWidth: 320 }}>
        <label className="label" htmlFor="set-holiday-country">
          Страна
        </label>
        <select id="set-holiday-country" className="field" value={country} disabled={!on} onChange={(e) => set({ holiday_country: e.target.value })}>
          {options.map((o) => (
            <option key={o.code} value={o.code}>
              {o.name}
            </option>
          ))}
        </select>
      </div>
      <p style={{ margin: 0, fontSize: 'calc(14px * var(--fs))', color: 'var(--muted)' }}>
        {top.includes(country)
          ? 'По производственному календарю: с переносами выходных и рабочими субботами.'
          : 'Государственные праздники страны; переносов выходных для неё нет.'}
      </p>
    </section>
  );
}

/**
 * «Ритм дня» — всё, что про время: во сколько напоминать по умолчанию,
 * утренняя сводка, тихие часы, вечерний итог. Раньше это были три карточки.
 * Время сохраняется само, когда уходишь из поля.
 */
export function RhythmCard() {
  const { data, reload, toast } = useApp();
  const s = data.settings;
  const save = async (body: Record<string, unknown>, ok?: string) => {
    try {
      await api('settings', 'PATCH', body);
      await reload();
      if (ok) toast(ok);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const timeField = (id: string, label: string, value: string, onSave: (v: string) => void) => (
    <div className="fld" style={{ maxWidth: 140 }}>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input id={id} className="field mono" type="time" defaultValue={value} onBlur={(e) => e.target.value && e.target.value !== value && onSave(e.target.value)} />
    </div>
  );
  const hint = { margin: 0, fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' } as const;
  return (
    <section className="card" aria-labelledby="set-rhythm">
      <h2 className="card-title display" id="set-rhythm">
        <Icon name="clock" />
        Ритм дня
      </h2>

      <div className="rhythm-row">
        {timeField('set-time', 'Напоминать по умолчанию в', s.deadline_time, (v) => save({ deadline_time: v }, 'Сохранено'))}
        <p style={hint}>Когда у задачи есть день, а время не указано: «Завтра» в окне задачи и свайпом, фраза без времени, задачи из заметки.</p>
      </div>

      {data.ai && (
        <div className="rhythm-row">
          <label className="check" style={{ padding: 0 }}>
            <input type="checkbox" checked={!!s.summary_time} onChange={(e) => save({ summary_time: e.target.checked ? '08:00' : null }, e.target.checked ? 'Сводка в 08:00' : 'Сводка выключена')} />
            <span className="check-text">Утренняя сводка от ИИ: сроки, напоминания, погода</span>
          </label>
          {s.summary_time && timeField('set-summary-time', 'Во сколько', s.summary_time, (v) => save({ summary_time: v }, 'Сохранено'))}
        </div>
      )}

      <div className="rhythm-row">
        <label className="check" style={{ padding: 0 }}>
          <input type="checkbox" checked={!!s.quiet_from} onChange={(e) => save(e.target.checked ? { quiet_from: '23:00', quiet_to: '07:00' } : { quiet_from: null, quiet_to: null })} />
          <span className="check-text">Тихие часы: ночью без уведомлений</span>
        </label>
        {s.quiet_from && s.quiet_to && (
          <>
            <div style={{ display: 'flex', gap: 10 }}>
              {timeField('q-from', 'С', s.quiet_from, (v) => save({ quiet_from: v, quiet_to: s.quiet_to }, 'Сохранено'))}
              {timeField('q-to', 'До', s.quiet_to, (v) => save({ quiet_from: s.quiet_from, quiet_to: v }, 'Сохранено'))}
            </div>
            <p style={hint}>Что пришлось на это время и не отмечено, придёт одним сообщением утром.</p>
          </>
        )}
      </div>

      <div className="rhythm-row">
        <label className="check" style={{ padding: 0 }}>
          <input type="checkbox" checked={!!s.review_time} onChange={(e) => save({ review_time: e.target.checked ? '21:00' : null }, e.target.checked ? 'Итог дня в 21:00' : undefined)} />
          <span className="check-text">Итог дня вечером: перенести несделанное на завтра</span>
        </label>
        {s.review_time && timeField('rev-time', 'Во сколько', s.review_time, (v) => save({ review_time: v }, 'Сохранено'))}
        {s.review_time && reviewAt(s.review_time, quietOf(s.quiet_from, s.quiet_to)) !== s.review_time && (
          <p style={hint}>Это время в тихих часах — итог придёт в {reviewAt(s.review_time, quietOf(s.quiet_from, s.quiet_to))}, перед ними.</p>
        )}
      </div>
    </section>
  );
}
