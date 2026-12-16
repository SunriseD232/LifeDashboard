'use client';

import Link from 'next/link';
import { useEffect, useState, type CSSProperties } from 'react';
import { api } from '@/lib/api';
import { formatMinor, money, parseAmount } from '@/lib/currencies';
import { localDay, plural } from '@/lib/dates';
import { periodRange, type Period, type PriceStat } from '@/lib/moneyReport';
import { Icon } from '../icons';
import { useMoney } from './MoneyShell';
import SectionTabs from '../SectionTabs';
import { MONEY_TABS } from '@/lib/superapp';
import { catColor, catLetter, ScopeSwitch, type Scope } from './MoneyParts';

interface Report {
  title: string;
  from: string;
  to: string;
  spend: number;
  income: number;
  prev_spend: number;
  prev_income: number;
  /** 6 периодов до выбранного; у дня — дни его недели (Пн…Вс). */
  bars: { from: string; to: string; short: string; spend: number; income: number }[];
  /** Отмеченные траты: нужные и «можно было без». */
  need?: { yes: number; no: number };
  categories: { id: string | null; name: string; spend: number; prev: number }[];
  payees: { name: string; spend: number; count: number }[];
  missing_rates: string[];
}

interface Insights {
  spend: number;
  prev: number;
  change: number | null;
  reason: { category_id: string | null; name: string; delta_minor: number } | null;
  need_no: number;
  save_total: number;
  budget: { limit: number; spent: number; elapsed: number } | null;
  cards: {
    kind: 'frequent' | 'need' | 'above' | 'subs' | 'cheaper';
    title: string;
    count?: number;
    amount_minor: number;
    save_minor: number | null;
    avg_minor?: number;
    category_id?: string | null;
    subs?: number;
    deal?: { last_payee: string; last_price: number; cheap_payee: string; cheap_price: number; currency: string };
  }[];
}

interface Calendar {
  from: string;
  to: string;
  days: { day: string; spend: number }[];
  weekday_avg: number[];
}

const WEEKDAY_IN = ['в воскресенье', 'в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу'];

const PERIOD_LABEL: Record<Period, string> = { day: 'День', week: 'Неделя', month: 'Месяц', year: 'Год' };
const PREV_LABEL: Record<Period, string> = { day: 'к прошлому дню', week: 'к прошлой неделе', month: 'к прошлому месяцу', year: 'к прошлому году' };

const pct = (now: number, before: number) => (before > 0 ? Math.round(((now - before) / before) * 100) : null);
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}%`;

/**
 * Отчёты: траты за неделю, месяц или год в основной валюте — со сравнением
 * с прошлым периодом, столбиками за 6 периодов, категориями (чек — по
 * позициям) и местами; ниже — бюджеты, цены из чеков и вопрос ИИ.
 */
export default function MoneyReport() {
  const { data, shown, aiOn } = useMoney();
  const base = data.settings!.base_currency;
  const [period, setPeriod] = useState<Period>('month');
  const [day, setDay] = useState(localDay());
  const [scope, setScope] = useState<Scope>('all');
  const [rep, setRep] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [openCat, setOpenCat] = useState<string | null>(null);
  const [tab, setTab] = useState<'where' | 'save'>('where');
  const [ins, setIns] = useState<Insights | null>(null);
  const [cal, setCal] = useState<Calendar | null>(null);

  useEffect(() => {
    let stop = false;
    setError(null);
    api<Report>(`money/report?period=${period}&day=${day}&scope=${scope}`)
      .then((r) => !stop && (setRep(r), setPicked(null)))
      .catch((e) => !stop && setError((e as Error).message));
    // Выводы и (для «Дней») календарь месяца — отдельными запросами, отчёт не ждёт их.
    // Старые сразу убираем: не показывать бюджет месяца на вкладке «Неделя».
    setIns(null);
    if (period !== 'day') setCal(null);
    api<Insights>(`money/report/insights?period=${period}&day=${day}&scope=${scope}&today=${localDay()}`)
      .then((r) => !stop && setIns(r))
      .catch(() => !stop && setIns(null));
    if (period === 'day')
      api<Calendar>(`money/report/calendar?period=day&day=${day}&scope=${scope}&today=${localDay()}`)
        .then((r) => !stop && setCal(r))
        .catch(() => !stop && setCal(null));
    return () => {
      stop = true;
    };
  }, [period, day, scope, data]);

  const today = localDay();
  const shift = (n: number) => {
    const next = periodRange(period, day, n).from;
    setDay(next > today ? today : next);
  };
  const isNow = rep ? today >= rep.from && today <= rep.to : true;
  const change = rep ? pct(rep.spend, rep.prev_spend) : null;
  const maxBar = rep ? Math.max(1, ...rep.bars.map((b) => b.spend)) : 1;
  const maxCat = rep?.categories[0]?.spend || 1;

  // Период и месяц: на телефоне — в цветной шапке, на компьютере — в ленте (две копии, одно состояние).
  const periodSeg = (cls: string) => (
    <div className={`seg ${cls}`} role="group" aria-label="Период" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
      {(['day', 'week', 'month', 'year'] as Period[]).map((p) => (
        <button key={p} type="button" aria-pressed={period === p} onClick={() => (setPeriod(p), setDay(today))}>
          {p === 'day' ? 'Дни' : PERIOD_LABEL[p]}
        </button>
      ))}
    </div>
  );
  const monthNav = (cls: string) => (
    <div className={`m-month ${cls}`}>
      <button className="icon-btn bare" type="button" aria-label="Раньше" onClick={() => shift(-1)}>
        <Icon name="back" />
      </button>
      {/* Нажать на название — календарь: любой день, неделя или месяц, в который он попадает. */}
      <label className="m-month-pick">
        <b>{rep?.title ?? periodRange(period, day).title}</b>
        <Icon name="calendar" size={16} />
        <input type="date" aria-label="Выбрать дату" value={day} max={today} onChange={(e) => e.target.value && setDay(e.target.value > today ? today : e.target.value)} />
      </label>
      <button className="icon-btn bare m-flip" type="button" aria-label="Позже" disabled={isNow} onClick={() => shift(1)}>
        <Icon name="back" />
      </button>
    </div>
  );
  const reason = ins?.reason && ins.change !== null && ins.change > 0 ? ins.reason : null;
  const budgetPct = ins?.budget && ins.budget.limit > 0 ? Math.round((ins.budget.spent / ins.budget.limit) * 100) : null;

  return (
    <>
      <header className="m-head">
        <div className="m-head-top">
          <h1 className="display m-h1" style={{ flex: 1 }}>
            Отчёты
          </h1>
          {monthNav('m-hnav m-ph')}
        </div>
        <SectionTabs items={MONEY_TABS} label="Деньги" />
        {periodSeg('m-hseg m-ph')}
        {rep && (
          <div className="m-hero m-ph">
            <div className="m-hero-row">
              <span className="m-hero-sum m-hero-sum-s mono">{money(rep.spend, base, { whole: true })}</span>
              {change !== null && change !== 0 && <span className={`m-hero-chip${change > 0 ? ' up' : ''}`}>{signed(change)}</span>}
            </div>
            {(reason || budgetPct !== null) && (
              <div className="m-hero-note">
                {reason && (
                  <>
                    Главная причина — {reason.name}: +{money(reason.delta_minor, base, { whole: true })}
                  </>
                )}
                {reason && budgetPct !== null && ' · '}
                {budgetPct !== null && `бюджет ${budgetPct}%`}
              </div>
            )}
          </div>
        )}
      </header>
      <main className="m-main">
        {periodSeg('m-dt')}
        <ScopeSwitch scope={scope} onChange={setScope} />
        {period !== 'day' && (
          <div className="seg m-tabs" role="group" aria-label="Что смотреть" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <button type="button" aria-pressed={tab === 'where'} onClick={() => setTab('where')}>
              Куда ушли
            </button>
            <button type="button" aria-pressed={tab === 'save'} onClick={() => setTab('save')}>
              Где сэкономить
            </button>
          </div>
        )}
        {monthNav('m-dt')}
        {error && (
          <p className="m-error" role="alert">
            {error}
          </p>
        )}

        {!rep && !error && (
          // Место под отчёт, пока он считается, — чтобы карточки ниже не прыгали.
          <section className="m-card m-reading" role="status" aria-busy="true" style={{ minHeight: 300, justifyContent: 'center' }}>
            <span className="m-spinner" aria-hidden="true" />
            <span className="muted">Считаю…</span>
          </section>
        )}
        {rep && (
          <>
            <section className="m-card" style={{ gap: 4 }}>
              <div className="muted m-small m-dt">Потрачено</div>
              <div className="display m-total m-dt">{money(rep.spend, base, { whole: true })}</div>
              <div className="muted m-small">
                {change !== null && change !== 0 && (
                  <>
                    <span className={change > 0 ? 'm-up' : 'm-down'}>{signed(change)}</span> {PREV_LABEL[period]} ·{' '}
                  </>
                )}
                доходы <span className="mono">{money(rep.income, base, { whole: true })}</span>
                {rep.income > 0 && (
                  <>
                    {' '}
                    · осталось <span className="mono">{money(rep.income - rep.spend, base, { whole: true, sign: true })}</span>
                  </>
                )}
              </div>
              {ins?.reason && ins.change !== null && ins.change > 0 && (
                <p className="m-dt" style={{ margin: '4px 0 0' }}>
                  Главная причина — {ins.reason.name}: <span className="mono m-up">+{money(ins.reason.delta_minor, base, { whole: true })}</span>.
                </p>
              )}
              {ins?.budget && ins.budget.limit > 0 && (
                <div style={{ marginTop: 6 }}>
                  <div className="m-row-between m-small muted">
                    <span>
                      Бюджет: {Math.round((ins.budget.spent / ins.budget.limit) * 100)}% из {money(ins.budget.limit, base, { whole: true })}
                    </span>
                    <span>{ins.budget.elapsed < 1 ? `прошло ${Math.round(ins.budget.elapsed * 100)}% месяца` : 'месяц закончился'}</span>
                  </div>
                  <span className="bar" style={{ marginTop: 4 }}>
                    <i
                      style={{
                        width: `${Math.min(100, Math.round((ins.budget.spent / ins.budget.limit) * 100))}%`,
                        background: ins.budget.spent / ins.budget.limit > Math.max(ins.budget.elapsed, 0.05) + 0.1 ? 'var(--warm)' : undefined,
                      }}
                    />
                  </span>
                </div>
              )}
              {period === 'day' && cal ? (
                <MonthCalendar cal={cal} sel={day} today={today} base={base} onPick={setDay} />
              ) : period === 'day' ? (
                <div className="m-bars m-bars-days" role="group" aria-label="Траты по дням недели — нажмите на день">
                  {rep.bars.map((b) => {
                    const on = b.from === rep.from;
                    return (
                      <button
                        key={b.from}
                        type="button"
                        className={`m-barcol${b.from === today ? ' now' : ''}${on ? ' on' : ''}`}
                        aria-pressed={on}
                        disabled={b.from > today}
                        aria-label={`${periodRange('day', b.from).title}: ${money(b.spend, base, { trim: true })}`}
                        onClick={() => setDay(b.from)}
                      >
                        <span className="m-barval mono">{b.spend ? formatMinor(b.spend, base, { whole: true }) : ''}</span>
                        <span className="m-barwrap">
                          <i style={{ height: `${b.spend ? Math.max(3, Math.round((b.spend / maxBar) * 100)) : 0}%` }} />
                        </span>
                        <span className="m-barlbl">
                          {b.short}
                          <small>{Number(b.from.slice(8))}</small>
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
              <div className="m-bars" role="group" aria-label="Траты по периодам">
                {rep.bars.map((b, i) => {
                  const last = i === rep.bars.length - 1;
                  const on = picked === i || (picked === null && last);
                  return (
                    <button
                      key={b.from}
                      type="button"
                      className={`m-barcol${last ? ' now' : ''}${on ? ' on' : ''}`}
                      aria-pressed={on}
                      aria-label={`${b.short}: ${money(b.spend, base, { trim: true })}${on ? '. Нажмите ещё раз — траты по дням' : ''}`}
                      title={`${b.short}: ${money(b.spend, base, { trim: true })}${on ? ' · ещё раз — по дням' : ''}`}
                      onClick={() => (picked === i ? setDay(b.from) : setPicked(i))}
                    >
                      <span className="m-barval mono">{on ? formatMinor(b.spend, base, { whole: true }) : ''}</span>
                      <span className="m-barwrap">
                        <i style={{ height: `${b.spend ? Math.max(3, Math.round((b.spend / maxBar) * 100)) : 0}%` }} />
                      </span>
                      <span className="m-barlbl">{b.short}</span>
                    </button>
                  );
                })}
              </div>
              )}
              {period !== 'day' && (() => {
                // Подпись под столбиками: какой период выбран, с полными датами.
                const sel = picked ?? rep.bars.length - 1;
                const bar = rep.bars[sel];
                return (
                  <p className="muted m-small" style={{ margin: 0 }} aria-live="polite">
                    <b>{periodRange(period, bar.from).title}</b>
                    {' · '}
                    {money(bar.spend, base, { trim: true })}
                    {sel === picked && picked !== rep.bars.length - 1 && (
                      <>
                        {' · '}
                        <button className="m-link-btn" type="button" onClick={() => setDay(bar.from)}>
                          открыть этот период
                        </button>
                      </>
                    )}
                  </p>
                );
              })()}
              {rep.need && rep.need.no > 0 && (
                <p className="m-small" style={{ margin: 0 }}>
                  Можно было без: <span className="mono" style={{ color: 'var(--warm)' }}>{money(rep.need.no, base, { whole: true })}</span>
                  {rep.spend > 0 && <span className="muted"> · {Math.round((rep.need.no / rep.spend) * 100)}% трат</span>}
                </p>
              )}
              {rep.missing_rates.length > 0 && (
                <p className="m-small" style={{ margin: 0, color: 'var(--warm)' }}>
                  Без операций в {rep.missing_rates.join(', ')}: нет курса (Настройки → Валюты).
                </p>
              )}
            </section>

            {tab === 'save' && period !== 'day' && <Savings ins={ins} base={base} />}

            {(tab === 'where' || period === 'day') && (
            <section className="m-card">
              <h2 className="m-card-title">По категориям</h2>
              {rep.categories.filter((c) => c.spend > 0).length === 0 && <p className="muted" style={{ margin: 0 }}>За этот период трат нет.</p>}
              {rep.categories
                .filter((c) => c.spend > 0)
                .map((c) => {
                  const d = pct(c.spend, c.prev);
                  const key = c.id ?? 'none';
                  const isOpen = openCat === key;
                  return (
                    <div key={key} className="m-catbar">
                      <button type="button" className="m-catbar-btn" aria-expanded={isOpen} onClick={() => setOpenCat(isOpen ? null : key)} style={{ '--ic': catColor(c.id ?? c.name) } as CSSProperties}>
                        <span className="m-cdot m-ph" aria-hidden="true">
                          {catLetter(c.name)}
                        </span>
                        <span className="m-row-between">
                          <span>
                            {c.name}
                            {d !== null && Math.abs(d) >= 10 && <small className={`m-delta ${d > 0 ? 'm-up' : 'm-down'}`}>{signed(d)}</small>}
                          </span>
                          <span className="mono">{money(c.spend, base, { trim: true })}</span>
                        </span>
                        <span className="bar">
                          <i style={{ width: `${Math.max(2, Math.round((c.spend / maxCat) * 100))}%` }} />
                        </span>
                      </button>
                      {isOpen && <CategoryDetail cat={key} name={c.name} period={period} day={day} from={rep.from} scope={scope} base={base} />}
                    </div>
                  );
                })}
            </section>
            )}

            {(tab === 'where' || period === 'day') && rep.payees.length > 0 && (
              <section className="m-card" style={{ gap: 0 }}>
                <h2 className="m-card-title" style={{ marginBottom: 6 }}>
                  Где больше всего
                </h2>
                {rep.payees.slice(0, 5).map((p) => (
                  <div key={p.name} className="m-kv m-kv-row">
                    <span>
                      {p.name} <span className="muted m-small">· {plural(p.count, 'раз', 'раза', 'раз')}</span>
                    </span>
                    <span className="mono">{money(p.spend, base, { trim: true })}</span>
                  </div>
                ))}
              </section>
            )}
          </>
        )}

        {/* Бюджеты и цены из чеков — к «Где сэкономить», вопрос ИИ — к «Куда ушли». */}
        {tab === 'save' && period !== 'day' && shown('prices') && <Prices />}
        {tab === 'save' && period !== 'day' && shown('budgets') && <Budgets />}
        {(tab === 'where' || period === 'day') && aiOn() && <Ask />}
      </main>
    </>
  );
}

/** Календарь месяца: цвет дня — сколько потрачено; нажать — этот день ниже. */
function MonthCalendar({ cal, sel, today, base, onPick }: { cal: Calendar; sel: string; today: string; base: string; onPick: (d: string) => void }) {
  const max = Math.max(1, ...cal.days.map((d) => d.spend));
  const lead = (new Date(`${cal.from}T12:00:00Z`).getUTCDay() + 6) % 7;
  const total = Number(cal.to.slice(8));
  const byDay = new Map(cal.days.map((d) => [d.day, d.spend]));
  const pick = byDay.get(sel);
  const wd = new Date(`${sel}T12:00:00Z`).getUTCDay();
  const usual = cal.weekday_avg[wd];
  return (
    <>
      <div className="m-cal" role="group" aria-label="Траты по дням месяца — нажмите на день">
        {['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((w) => (
          <span key={w} className="m-cal-wd">
            {w}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`e${i}`} />
        ))}
        {Array.from({ length: total }, (_, i) => {
          const day = `${cal.from.slice(0, 8)}${String(i + 1).padStart(2, '0')}`;
          const v = byDay.get(day);
          const future = day > today;
          const k = v ? 0.18 + 0.82 * (v / max) : 0;
          return (
            <button
              key={day}
              type="button"
              className={`m-cal-d${day === sel ? ' on' : ''}${day === today ? ' now' : ''}`}
              disabled={future}
              aria-pressed={day === sel}
              aria-label={`${i + 1}: ${v ? money(v, base, { trim: true }) : 'трат нет'}`}
              style={v ? { background: `color-mix(in srgb, var(--m-heat, var(--accent)) ${Math.round(k * 100)}%, transparent)`, color: k > 0.55 ? '#fff' : undefined } : undefined}
              onClick={() => onPick(day)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      {pick !== undefined && usual > 0 && (
        <p className="muted m-small" style={{ margin: 0 }}>
          Обычно {WEEKDAY_IN[wd]} — около {money(usual, base, { whole: true })}
          {pick > usual * 1.5 ? ', этот день заметно дороже' : pick < usual * 0.5 ? ', этот день экономнее' : ''}.
        </p>
      )}
    </>
  );
}

/** «Где сэкономить»: карточки по правилам, тап — операции категории. */
function Savings({ ins, base }: { ins: Insights | null; base: string }) {
  if (!ins) return null;
  if (!ins.cards.length)
    return (
      <section className="m-card">
        <p className="muted" style={{ margin: 0 }}>
          Явных мест для экономии не нашёл: частых мелких трат, роста категорий и «можно было без» за этот период нет.
        </p>
      </section>
    );
  const m = (n: number) => money(n, base, { whole: true });
  return (
    <>
      {ins.save_total > 0 && (
        <section className="m-card" style={{ gap: 2 }}>
          <div className="muted m-small">Можно было сэкономить</div>
          <div className="display m-total">≈ {m(ins.save_total)}</div>
          <div className="muted m-small">оценка по карточкам ниже, они могут пересекаться</div>
        </section>
      )}
      {ins.cards.map((c, i) => (
        <section key={i} className="m-card" style={{ gap: 2 }}>
          <b>{c.title}</b>
          <span className="m-small">
            {c.kind === 'frequent' && (
              <>
                {plural(c.count ?? 0, 'раз', 'раза', 'раз')} · {m(c.amount_minor)} · в среднем {m(c.avg_minor ?? 0)}. Вдвое реже — сберегли бы {m(c.save_minor ?? 0)}.
              </>
            )}
            {c.kind === 'need' && <>Отмечено как «можно было без»: {m(c.amount_minor)}.</>}
            {c.kind === 'above' && (
              <>
                {m(c.amount_minor)} против обычных {m(c.avg_minor ?? 0)} — на {m(c.save_minor ?? 0)} больше.
              </>
            )}
            {c.kind === 'subs' && (
              <>
                {m(c.amount_minor)} в месяц = {m(c.amount_minor * 12)} в год · {plural(c.subs ?? 0, 'платёж', 'платежа', 'платежей')}. Проверьте, всеми ли пользуетесь.
              </>
            )}
            {c.kind === 'cheaper' && c.deal && (
              <>
                В «{c.deal.cheap_payee}» было {money(c.deal.cheap_price, c.deal.currency, { trim: true })}, в последний раз в «{c.deal.last_payee}» — {money(c.deal.last_price, c.deal.currency, { trim: true })}.
              </>
            )}
          </span>
          {c.kind === 'subs' && (
            <Link className="m-link-btn" href="/money/recurring" style={{ alignSelf: 'flex-start' }}>
              Регулярные платежи
            </Link>
          )}
        </section>
      ))}
    </>
  );
}

interface CatReport {
  ops: { id: string; day: string; payee: string | null; base_minor: number }[];
  trend: { from: string; short: string; spend: number }[];
}

/** Раскрытая категория: 6 месяцев столбиками и её траты за период. */
function CategoryDetail({ cat, name, period, day, from, scope, base }: { cat: string; name: string; period: Period; day: string; from: string; scope: Scope; base: string }) {
  const [r, setR] = useState<CatReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setR(null);
    api<CatReport>(`money/report/category?cat=${encodeURIComponent(cat)}&period=${period}&day=${day}&scope=${scope}`)
      .then(setR)
      .catch((e) => setError((e as Error).message));
  }, [cat, period, day, scope]);
  if (error) return <p className="m-error">{error}</p>;
  if (!r) return <span className="muted m-small">Считаю…</span>;
  const max = Math.max(1, ...r.trend.map((t) => t.spend));
  const avg = r.trend.slice(0, 5).reduce((s, t) => s + t.spend, 0) / 5;
  const last = r.trend[r.trend.length - 1];
  return (
    <div className="m-catdetail">
      <div className="m-bars m-bars-mini" role="list" aria-label={`«${name}» за 6 месяцев`}>
        {r.trend.map((t, i) => (
          <div key={t.from} role="listitem" className={`m-barcol${i === r.trend.length - 1 ? ' now on' : ''}`} aria-label={`${t.short}: ${money(t.spend, base, { trim: true })}`}>
            <span className="m-barwrap">
              <i style={{ height: `${t.spend ? Math.max(3, Math.round((t.spend / max) * 100)) : 0}%` }} />
            </span>
            <span className="m-barlbl">{t.short}</span>
          </div>
        ))}
      </div>
      {avg > 0 && (
        <small className="muted">
          В среднем {money(Math.round(avg), base, { whole: true })} в месяц, в {last.short.toLowerCase()} — {money(last.spend, base, { whole: true })}
        </small>
      )}
      {r.ops.slice(0, 8).map((o) => (
        <div key={o.id} className="m-kv">
          <span>
            <span className="muted m-small">{new Date(`${o.day}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })}</span> {o.payee || 'Без названия'}
          </span>
          <span className="mono">{money(o.base_minor, base, { trim: true })}</span>
        </div>
      ))}
      {!r.ops.length && <small className="muted">За этот период трат нет.</small>}
      {period !== 'year' && r.ops.length > 0 && (
        <Link className="m-card-link" href={`/money/ops?cat=${encodeURIComponent(cat)}&month=${(r.ops[0]?.day ?? from).slice(0, 7)}`}>
          {r.ops.length > 8 ? `Все ${r.ops.length} в «Операциях»` : 'Открыть в «Операциях»'}
        </Link>
      )}
    </div>
  );
}

/** Бюджеты на текущий месяц: сколько потрачено из лимита; лимиты правятся здесь же. */
function Budgets() {
  const { data, reload, toast } = useMoney();
  const base = data.settings!.base_currency;
  const [edit, setEdit] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const cats = data.categories.filter((c) => c.kind === 'expense');
  const spent = new Map<string | null, number>();
  for (const p of data.month_parts) spent.set(p.category_id, (spent.get(p.category_id) ?? 0) + p.base_minor);
  const limits = new Map(data.budgets.map((b) => [b.category_id, b.limit_minor]));

  async function save() {
    try {
      for (const c of cats) {
        const raw = drafts[c.id];
        if (raw === undefined) continue;
        const n = raw.trim() ? parseAmount(raw, base) : null;
        if (raw.trim() && !n) throw new Error(`«${c.name}»: введите сумму, например 12000.`);
        if ((n ?? null) !== (limits.get(c.id) ?? null)) await api('money/budgets', 'PUT', { category_id: c.id, limit_minor: n });
      }
      await reload();
      setEdit(false);
      setDrafts({});
      toast('Бюджеты сохранены');
    } catch (e) {
      toast((e as Error).message);
    }
  }

  return (
    <section className="m-card" id="budgets">
      <div className="m-card-head">
        <h2 className="m-card-title">Бюджеты на месяц</h2>
        {!edit && (
          <button className="m-card-link m-link-btn" type="button" onClick={() => setEdit(true)}>
            {data.budgets.length ? 'Изменить' : 'Задать'}
          </button>
        )}
      </div>
      {!edit && !data.budgets.length && <p className="muted" style={{ margin: 0 }}>Задайте лимит на кафе или развлечения — на главной будет видно, сколько осталось.</p>}
      {!edit &&
        data.budgets.map((b) => {
          const s = spent.get(b.category_id) ?? 0;
          const share = s / b.limit_minor;
          return (
            <div key={b.category_id} className="m-catbar">
              <div className="m-row-between">
                <span>{cats.find((c) => c.id === b.category_id)?.name}</span>
                <span className="mono">
                  {money(s, base, { trim: true })} <span className="muted">/ {money(b.limit_minor, base, { trim: true })}</span>
                </span>
              </div>
              <div className={`bar${share >= 0.9 ? ' warm' : ''}`}>
                <i style={{ width: `${Math.min(100, Math.max(2, Math.round(share * 100)))}%` }} />
              </div>
              <small className="muted">{share >= 1 ? `сверх на ${money(s - b.limit_minor, base, { trim: true })}` : `осталось ${money(b.limit_minor - s, base, { trim: true })}`}</small>
            </div>
          );
        })}
      {edit && (
        <>
          <p className="muted m-small" style={{ margin: 0 }}>
            Лимит в месяц, {base}. Пусто — без бюджета.
          </p>
          {cats.map((c) => (
            <label key={c.id} className="m-row-between m-budget-row">
              <span>{c.name}</span>
              <input
                className="field mono"
                inputMode="decimal"
                placeholder="—"
                aria-label={`Бюджет: ${c.name}`}
                value={drafts[c.id] ?? (limits.has(c.id) ? formatMinor(limits.get(c.id)!, base, { trim: true }).replace(/\s/g, '') : '')}
                onChange={(e) => setDrafts((d) => ({ ...d, [c.id]: e.target.value }))}
              />
            </label>
          ))}
          <div className="m-row">
            <button className="btn btn-ghost" type="button" onClick={() => (setEdit(false), setDrafts({}))}>
              Отмена
            </button>
            <button className="btn btn-primary" type="button" style={{ flex: 1 }} onClick={save}>
              Сохранить
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** Цены товаров из чеков: что подорожало; поиск и история одного товара. */
function Prices() {
  const [items, setItems] = useState<PriceStat[] | null>(null);
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<PriceStat | null>(null);
  const [history, setHistory] = useState<{ day: string; payee: string | null; unit_price: number; name: string }[]>([]);

  useEffect(() => {
    const t = setTimeout(() => {
      api<{ items: PriceStat[] }>(`money/prices?q=${encodeURIComponent(q)}`)
        .then((r) => setItems(r.items))
        .catch(() => setItems([]));
    }, q ? 300 : 0);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    if (!open) return;
    api<{ history: typeof history }>(`money/prices?key=${encodeURIComponent(open.key)}`).then((r) => setHistory(r.history));
  }, [open]);

  if (items === null || (!items.length && !q)) return null;
  const list = all || q ? items : items.filter((p) => p.change !== null).slice(0, 5);
  const per = (p: PriceStat) => (p.unit ? ` за ${p.unit}` : '');

  return (
    <section className="m-card">
      <div className="m-card-head">
        <h2 className="m-card-title">Цены по чекам</h2>
        <button className="m-card-link m-link-btn" type="button" onClick={() => setAll(!all)}>
          {all ? 'Свернуть' : 'Все товары'}
        </button>
      </div>
      {(all || q) && <input className="field" type="search" placeholder="Молоко, бананы…" aria-label="Найти товар" value={q} onChange={(e) => setQ(e.target.value)} />}
      {!list.length && <p className="muted" style={{ margin: 0 }}>{q ? 'Ничего не нашлось.' : 'Цены появятся, когда один товар попадёт хотя бы в два чека.'}</p>}
      {list.map((p) => (
        <div key={p.key}>
          <button type="button" className="m-price" aria-expanded={open?.key === p.key} onClick={() => setOpen(open?.key === p.key ? null : p)}>
            <span className="m-op-t">
              <b>
                {p.name}
                {per(p)}
              </b>
              <small>
                {plural(p.count, 'покупка', 'покупки', 'покупок')}
                {p.last.payee ? ` · ${p.last.payee}` : ''}
              </small>
            </span>
            <span className="m-op-r">
              <span className="mono">
                {p.change !== null && <span className="muted">{formatMinor(p.first.price, p.currency)} → </span>}
                {formatMinor(p.last.price, p.currency)}
              </span>
              {p.change !== null && p.change !== 0 && <small className={`mono ${p.change > 0 ? 'm-up' : 'm-down'}`}>{signed(p.change)}</small>}
            </span>
          </button>
          {open?.key === p.key && (
            <div className="m-kv-box" style={{ marginBottom: 8 }}>
              {history.map((h, i) => (
                <div key={i} className="m-kv">
                  <span className="muted">
                    {new Date(`${h.day}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', year: '2-digit' })}
                    {h.payee ? ` · ${h.payee}` : ''}
                  </span>
                  <span className="mono">{money(h.unit_price, p.currency)}</span>
                </div>
              ))}
              {p.min < p.last.price && (
                <div className="m-kv">
                  <span className="muted">Дешевле всего было</span>
                  <span className="mono">{money(p.min, p.currency)}</span>
                </div>
              )}
            </div>
          )}
        </div>
      ))}
    </section>
  );
}

const EXAMPLES = ['Сколько ушло на кафе за 3 месяца?', 'Где я трачу больше всего?', 'Что подорожало?', 'В каком месяце я потратил больше всего?'];

/** Вопрос ИИ о своих деньгах — по данным за год. */
export function Ask() {
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<{ q: string; a: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(question: string) {
    const t = question.trim();
    if (!t) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ answer: string }>('money/ask', 'POST', { question: t, today: localDay() });
      setAnswer({ q: t, a: r.answer });
      setQ('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="m-card">
      <h2 className="m-card-title">Спросить о своих тратах</h2>
      {answer && (
        <div className="m-answer" aria-live="polite">
          <small className="muted">{answer.q}</small>
          <p>{answer.a}</p>
        </div>
      )}
      <form
        className="m-row"
        onSubmit={(e) => {
          e.preventDefault();
          send(q);
        }}
      >
        <input className="field" placeholder="Сколько ушло на такси в сентябре?" aria-label="Вопрос" value={q} maxLength={500} disabled={busy} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
        <button className="btn btn-primary" type="submit" disabled={busy || !q.trim()}>
          {busy ? <span className="m-spinner m-spinner-light" aria-hidden="true" /> : 'Спросить'}
        </button>
      </form>
      {!answer && !busy && (
        <div className="m-chips">
          {EXAMPLES.map((x) => (
            <button key={x} type="button" className="chip" onClick={() => send(x)}>
              {x}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p className="m-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
