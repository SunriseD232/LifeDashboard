'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { localDay, plural } from '@/lib/dates';
import { cleanSec, fmtClock, fmtDur, fmtNum, TOPIC_TEMPLATES, type FocusData, type FocusQuestion, type FocusSession, type FocusTopic } from '@/lib/focus';
import { FOCUS_STEPS, focusHeat } from '@/lib/heat';
import { addDays, weekday } from '@/lib/recur';
import { useApp } from './AppShell';
import Confirm from './Confirm';
import { Icon } from './icons';
import MonthHeat from './MonthHeat';
import { Fab, Sheet } from './Phone';

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const dm = (day: string) => `${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
const dayLabel = (day: string, today: string) => (day === today ? 'Сегодня' : day === addDays(today, -1) ? 'Вчера' : dm(day));
const LAST_TOPIC = 'ld_focus_topic';

/**
 * «Фокус»: одна кнопка «Начать» → таймер чистого времени («Отвлёкся» ставит
 * паузу) → «Закончить» и итог в три необязательных поля: сколько сделал, что
 * понял (заметка с меткой направления), что осталось непонятным (список «не
 * понимаю»). Вопрос закрывается только своим объяснением — оно тоже заметка.
 */
export default function Focus() {
  const { toast, reload, now: clock } = useApp();
  const [f, setF] = useState<FocusData | null>(null);
  const [skew, setSkew] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  const [topicId, setTopicId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<null | { kind: 'finish'; s?: FocusSession } | { kind: 'retro' } | { kind: 'explain'; q: FocusQuestion } | { kind: 'edit'; s: FocusSession } | { kind: 'topics' }>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<FocusData>('focus');
    setSkew(Date.parse(r.now) - Date.now());
    setF(r);
    return r;
  }, []);

  useEffect(() => {
    load()
      .then((r) => {
        const saved = localStorage.getItem(LAST_TOPIC);
        const active = r.topics.filter((t) => !t.archived);
        setTopicId(r.running?.topic_id ?? (active.some((t) => t.id === saved) ? saved : (active[0]?.id ?? null)));
      })
      .catch((e) => toast((e as Error).message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Наступил новый день, а экран открыт — «сегодня» и неделя берутся с сервера заново.
  const dayNow = localDay(clock);
  const loadedDay = useRef(dayNow);
  useEffect(() => {
    if (loadedDay.current === dayNow) return;
    loadedDay.current = dayNow;
    load().catch(() => {});
  }, [dayNow, load]);

  const running = f?.running ?? null;
  useEffect(() => {
    if (!running || running.paused_at) return;
    const t = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);

  /** Запрос → перечитать «Фокус» (и главную — там плитка и заметки). */
  const act = async (req: () => Promise<unknown>, done?: string, app = false) => {
    if (busy) return false;
    setBusy(true);
    try {
      await req();
      await load();
      if (app) void reload();
      if (done) toast(done);
      return true;
    } catch (e) {
      toast((e as Error).message);
      await load().catch(() => {});
      return false;
    } finally {
      setBusy(false);
    }
  };

  const start = () => {
    if (topicId) localStorage.setItem(LAST_TOPIC, topicId);
    void act(() => api('focus-sessions', 'POST', { topic_id: topicId }), undefined, true);
  };

  const now = tick + skew;
  const topics = f?.topics ?? [];
  const active = topics.filter((t) => !t.archived);
  const byId = useMemo(() => new Map(topics.map((t) => [t.id, t])), [topics]);
  const today = f?.today ?? '';

  // Телефон: «+» посередине меню — главное действие экрана.
  // eslint-disable-next-line react-hooks/rules-of-hooks
  Fab({ label: running ? 'Закончить сессию' : 'Начать фокус', onClick: () => (running ? setSheet({ kind: 'finish', s: running }) : start()) });

  if (!f) {
    return (
      <>
        <Head onTopics={() => {}} />
        <p className="muted" style={{ padding: 16 }}>
          Загружаю…
        </p>
      </>
    );
  }

  const fixes = f.sessions.filter((s) => s.auto_closed);
  const open = f.questions.filter((q) => !q.closed_at);
  const closed = f.questions.filter((q) => q.closed_at);
  const todaySec = f.sessions.filter((s) => s.day === today).reduce((n, s) => n + s.clean_sec, 0) + (running && running.day === today ? cleanSec(running, now) : 0);

  return (
    <>
      <Head onTopics={() => setSheet({ kind: 'topics' })} />

      <div className="fc-layout">
        <div className="fc-col">
          <section className={`card fc-hero${running ? ' on' : ''}`} aria-labelledby="fc-now">
            {running ? (
              <>
                <h2 id="fc-now" className="fc-topic">
                  {running.topic_id ? (byId.get(running.topic_id)?.title ?? 'Направление') : 'Без направления'}
                </h2>
                <div className="fc-clock display" role="timer" aria-live="off">
                  {fmtClock(cleanSec(running, now))}
                </div>
                <p className="fc-state">
                  {running.paused_at ? 'На паузе — это время не считается' : 'Идёт чистое время'}
                  {running.distractions > 0 && ` · отвлекался ${plural(running.distractions, 'раз', 'раза', 'раз')}`}
                </p>
                <div className="fc-btns">
                  {running.paused_at ? (
                    <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => act(() => api(`focus-sessions/${running.id}`, 'PATCH', { act: 'resume' }))}>
                      <Icon name="repeat" size={18} /> Продолжить
                    </button>
                  ) : (
                    <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => act(() => api(`focus-sessions/${running.id}`, 'PATCH', { act: 'pause' }))}>
                      <Icon name="wave" size={18} /> Отвлёкся
                    </button>
                  )}
                  <button className="btn btn-primary" type="button" disabled={busy} onClick={() => setSheet({ kind: 'finish', s: running })}>
                    <Icon name="check" size={18} /> Закончить
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2 id="fc-now" className="fc-topic">
                  {todaySec >= 60 ? `Сегодня ${fmtDur(todaySec)} чистого времени` : 'Чистое время'}
                </h2>
                {active.length ? (
                  <div className="fc-chips" role="group" aria-label="Направление">
                    {active.map((t) => (
                      <button key={t.id} type="button" className="chip" aria-pressed={topicId === t.id} onClick={() => setTopicId(t.id)}>
                        {t.title}
                      </button>
                    ))}
                    <button type="button" className="chip" aria-pressed={topicId === null} onClick={() => setTopicId(null)}>
                      Без направления
                    </button>
                  </div>
                ) : (
                  <QuickTopics
                    onAdd={async (t) => {
                      const ok = await act(async () => {
                        const r = await api<{ id: string }>('focus-topics', 'POST', t);
                        setTopicId(r.id);
                      });
                      return ok;
                    }}
                  />
                )}
                <button className="btn btn-primary fc-start" type="button" disabled={busy} onClick={start}>
                  <Icon name="timer" size={20} /> Начать
                </button>
                <button className="btn btn-ghost fc-retro" type="button" onClick={() => setSheet({ kind: 'retro' })}>
                  Добавить задним числом
                </button>
              </>
            )}
          </section>

          {fixes.map((s) => (
            <section key={s.id} className="card fc-fix" role="status">
              <p>
                <Icon name="clock" size={18} /> Сессия {dayLabel(s.day, today).toLowerCase()} закрылась сама через {fmtDur(s.clean_sec)}. Сколько было на самом деле?
              </p>
              <div className="fc-btns">
                <button className="btn btn-ghost" type="button" onClick={() => setSheet({ kind: 'edit', s })}>
                  Поправить
                </button>
                <button className="btn btn-ghost" type="button" onClick={() => act(() => api(`focus-sessions/${s.id}`, 'PATCH', { ok: true }))}>
                  Всё верно
                </button>
              </div>
            </section>
          ))}

          <Questions
            open={open}
            closed={closed}
            byId={byId}
            busy={busy}
            onAdd={(text) => act(() => api('focus-questions', 'POST', { text, topic_id: running?.topic_id ?? topicId }))}
            onExplain={(q) => setSheet({ kind: 'explain', q })}
            onReopen={(q) => act(() => api(`focus-questions/${q.id}`, 'PATCH', { reopen: true }))}
            onDelete={(q) => act(() => api(`focus-questions/${q.id}`, 'DELETE'), 'Вопрос удалён')}
          />
        </div>

        <div className="fc-col">
          <WeekCard f={f} now={now} byId={byId} />
          <MonthHeat
            id="fc-heat"
            color="var(--sec-focus)"
            days={focusHeat(f.days, running && { day: running.day, sec: cleanSec(running, now) })}
            steps={FOCUS_STEPS}
            today={today}
            fmt={fmtDur}
          />
          <History f={f} byId={byId} onEdit={(s) => setSheet({ kind: 'edit', s })} />
        </div>
      </div>

      {sheet?.kind === 'finish' && (running || sheet.s) && (
        <FinishSheet
          topic={(sheet.s ?? running)!.topic_id ? (byId.get((sheet.s ?? running)!.topic_id!) ?? null) : null}
          busy={busy}
          onClose={() => setSheet(null)}
          onSave={async (b) => {
            let auto = false;
            const ok = await act(
              async () => {
                auto = !!(await api<{ auto_closed?: boolean }>(`focus-sessions/${(sheet.s ?? running)!.id}`, 'PATCH', { act: 'stop', ...b })).auto_closed;
              },
              undefined,
              true,
            );
            if (ok) {
              toast(auto ? 'Сессия закрылась сама через 3 ч — итог сохранён, время можно поправить' : b.understood ? 'Сохранено. «Что понял» — в заметках' : 'Сессия сохранена');
              setSheet(null);
            }
          }}
        />
      )}
      {sheet?.kind === 'retro' && (
        <RetroSheet
          topics={active}
          topicId={topicId}
          today={today}
          busy={busy}
          onClose={() => setSheet(null)}
          onSave={async (b) => {
            if (await act(() => api('focus-sessions', 'POST', b), 'Сессия добавлена', true)) setSheet(null);
          }}
        />
      )}
      {sheet?.kind === 'explain' && (
        <ExplainSheet
          q={sheet.q}
          busy={busy}
          onClose={() => setSheet(null)}
          onSave={async (explanation) => {
            if (await act(() => api(`focus-questions/${sheet.q.id}`, 'PATCH', { explanation }), 'Понято. Объяснение — в заметках', true)) setSheet(null);
          }}
        />
      )}
      {sheet?.kind === 'edit' && (
        <EditSheet
          s={sheet.s}
          topic={sheet.s.topic_id ? (byId.get(sheet.s.topic_id) ?? null) : null}
          busy={busy}
          onClose={() => setSheet(null)}
          onSave={async (b) => {
            if (await act(() => api(`focus-sessions/${sheet.s.id}`, 'PATCH', b), 'Сохранено', true)) setSheet(null);
          }}
          onDelete={async () => {
            if (await act(() => api(`focus-sessions/${sheet.s.id}`, 'DELETE'), 'Сессия удалена', true)) setSheet(null);
          }}
        />
      )}
      {sheet?.kind === 'topics' && (
        <TopicsSheet
          topics={topics}
          busy={busy}
          onClose={() => setSheet(null)}
          onAdd={(t) => act(() => api('focus-topics', 'POST', t))}
          onPatch={(t, b) => act(() => api(`focus-topics/${t.id}`, 'PATCH', b))}
          onDelete={(t) => act(() => api(`focus-topics/${t.id}`, 'DELETE'), 'Направление удалено, часы остались')}
        />
      )}
    </>
  );
}

function Head({ onTopics }: { onTopics: () => void }) {
  return (
    <div className="page-head">
      <h1 className="h1 display" style={{ flex: 1 }}>
        Фокус
      </h1>
      <button className="btn btn-ghost" type="button" onClick={onTopics}>
        <Icon name="list" size={18} /> Направления
      </button>
    </div>
  );
}

function QuickTopics({ onAdd }: { onAdd: (t: { title: string; unit: string }) => Promise<boolean> }) {
  return (
    <div>
      <p className="fc-hint">Чем занимаетесь? Направление — чтобы видеть часы и результат по каждому.</p>
      <div className="fc-chips">
        {TOPIC_TEMPLATES.map((t) => (
          <button key={t.title} type="button" className="chip" onClick={() => onAdd(t)}>
            <Icon name="plus" size={14} /> {t.title}
            {t.unit && <small className="muted"> · {t.unit}</small>}
          </button>
        ))}
      </div>
    </div>
  );
}

function WeekCard({ f, now, byId }: { f: FocusData; now: number; byId: Map<string, FocusTopic> }) {
  const from = addDays(f.today, -((weekday(f.today) + 6) % 7));
  const prevFrom = addDays(from, -7);
  const all = f.running ? [...f.sessions, { ...f.running, clean_sec: cleanSec(f.running, now) }] : f.sessions;
  const week = all.filter((s) => s.day >= from && s.day <= f.today);
  const prev = all.filter((s) => s.day >= prevFrom && s.day < from).reduce((n, s) => n + s.clean_sec, 0);
  const total = week.reduce((n, s) => n + s.clean_sec, 0);
  const days = WD.map((_, i) => {
    const day = addDays(from, i);
    return { day, sec: week.filter((s) => s.day === day).reduce((n, s) => n + s.clean_sec, 0) };
  });
  const max = Math.max(3600, ...days.map((d) => d.sec));
  const per = new Map<string | null, { sec: number; result: number }>();
  for (const s of week) {
    const p = per.get(s.topic_id) ?? { sec: 0, result: 0 };
    p.sec += s.clean_sec;
    p.result += s.result ?? 0;
    per.set(s.topic_id, p);
  }
  // Серия: дни подряд с чистым временем, считая сегодня (или со вчера, если сегодня ещё не начинали).
  const daysWith = new Set(all.filter((s) => s.clean_sec >= 60).map((s) => s.day));
  let streak = 0;
  for (let d = daysWith.has(f.today) ? f.today : addDays(f.today, -1); daysWith.has(d); d = addDays(d, -1)) streak++;

  return (
    <section className="card" aria-labelledby="fc-week">
      <h2 id="fc-week" className="card-title display">
        <Icon name="chart" /> Неделя
      </h2>
      <div className="fc-total">
        <b className="display">{fmtDur(total)}</b>
        <span className="muted">
          чистого времени{prev ? ` · на прошлой ${fmtDur(prev)}` : ''}
          {streak > 1 ? ` · ${plural(streak, 'день', 'дня', 'дней')} подряд` : ''}
        </span>
      </div>
      <div className="fc-bars" role="img" aria-label={days.map((d, i) => `${WD[i]}: ${fmtDur(d.sec)}`).join(', ')}>
        {days.map((d, i) => (
          <div key={d.day} className={`fc-bar${d.day === f.today ? ' today' : ''}`}>
            <i style={{ height: `${Math.max(d.sec ? 6 : 2, Math.round((d.sec / max) * 100))}%` }} />
            <small>{WD[i]}</small>
          </div>
        ))}
      </div>
      {per.size > 0 && (
        <ul className="fc-per">
          {[...per].sort((a, b) => b[1].sec - a[1].sec).map(([id, p]) => {
            const t = id ? byId.get(id) : null;
            return (
              <li key={id ?? 'none'}>
                <span>{t?.title ?? 'Без направления'}</span>
                <span className="muted">
                  {fmtDur(p.sec)}
                  {t?.unit && p.result ? ` · ${fmtNum(p.result)} ${t.unit}` : ''}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function History({ f, byId, onEdit }: { f: FocusData; byId: Map<string, FocusTopic>; onEdit: (s: FocusSession) => void }) {
  const list = f.sessions.slice(0, 12);
  if (!list.length) return null;
  return (
    <section className="card" aria-labelledby="fc-hist">
      <h2 id="fc-hist" className="card-title display">
        <Icon name="clock" /> Сессии
      </h2>
      <ul className="fc-list">
        {list.map((s) => {
          const t = s.topic_id ? byId.get(s.topic_id) : null;
          return (
            <li key={s.id}>
              <button type="button" className="fc-row" onClick={() => onEdit(s)}>
                <span className="fc-row-main">
                  <b>{t?.title ?? 'Без направления'}</b>
                  <small className="muted">
                    {dayLabel(s.day, f.today)}
                    {t?.unit && s.result !== null ? ` · ${fmtNum(s.result)} ${t.unit}` : ''}
                    {s.note_id ? ' · есть «что понял»' : ''}
                  </small>
                </span>
                <span className="fc-row-val">{fmtDur(s.clean_sec)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Questions(p: {
  open: FocusQuestion[];
  closed: FocusQuestion[];
  byId: Map<string, FocusTopic>;
  busy: boolean;
  onAdd: (text: string) => Promise<boolean>;
  onExplain: (q: FocusQuestion) => void;
  onReopen: (q: FocusQuestion) => void;
  onDelete: (q: FocusQuestion) => void;
}) {
  const [text, setText] = useState('');
  const [del, setDel] = useState<FocusQuestion | null>(null);
  return (
    <section className="card" aria-labelledby="fc-q">
      <h2 id="fc-q" className="card-title display">
        <Icon name="help" /> Не понимаю{p.open.length ? ` · ${p.open.length}` : ''}
      </h2>
      <form
        className="fc-add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (text.trim() && (await p.onAdd(text.trim()))) setText('');
        }}
      >
        <input className="field" aria-label="Что непонятно" placeholder="Что непонятно? Например: замыкания" maxLength={300} value={text} onChange={(e) => setText(e.target.value)} />
        <button className="btn btn-primary" type="submit" disabled={p.busy || !text.trim()} aria-label="Добавить вопрос">
          <Icon name="plus" size={18} />
        </button>
      </form>
      {p.open.length ? (
        <ul className="fc-list">
          {p.open.map((q) => (
            <li key={q.id} className="fc-q">
              <span className="fc-row-main">
                <b>{q.text}</b>
                {q.topic_id && p.byId.get(q.topic_id) && <small className="muted">{p.byId.get(q.topic_id)!.title}</small>}
              </span>
              <button className="btn btn-ghost fc-sm" type="button" onClick={() => p.onExplain(q)}>
                Понял
              </button>
              <button className="icon-btn bare" type="button" aria-label={`Удалить «${q.text}»`} onClick={() => setDel(q)}>
                <Icon name="trash" size={18} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fc-hint">Пусто. Записывайте сюда, что осталось непонятным, — закрыть вопрос можно только объяснив его своими словами.</p>
      )}
      {p.closed.length > 0 && (
        <details className="fc-closed">
          <summary>Понято за месяц — {p.closed.length}</summary>
          <ul className="fc-list">
            {p.closed.map((q) => (
              <li key={q.id} className="fc-q">
                <span className="fc-row-main">
                  <s>{q.text}</s>
                </span>
                {q.note_id && (
                  <Link className="btn btn-ghost fc-sm" href={`/notes?open=${q.note_id}`}>
                    Конспект
                  </Link>
                )}
                <button className="btn btn-ghost fc-sm" type="button" onClick={() => p.onReopen(q)}>
                  Вернуть
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {del && (
        <Confirm
          title="Удалить вопрос?"
          text={`«${del.text}» пропадёт из списка.`}
          action="Удалить"
          onConfirm={() => {
            p.onDelete(del);
            setDel(null);
          }}
          onCancel={() => setDel(null)}
        />
      )}
    </section>
  );
}

const lines = (v: string) =>
  v
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => x.slice(0, 300));

function FinishSheet({ topic, busy, onClose, onSave }: { topic: FocusTopic | null; busy: boolean; onClose: () => void; onSave: (b: { result?: string; understood?: string; questions?: string[] }) => void }) {
  const [result, setResult] = useState('');
  const [understood, setUnderstood] = useState('');
  const [questions, setQuestions] = useState('');
  return (
    <Sheet title="Итог сессии" onClose={onClose}>
      <form
        className="fc-form"
        onSubmit={(e) => {
          e.preventDefault();
          onSave({ result: result || undefined, understood: understood.trim() || undefined, questions: lines(questions) });
        }}
      >
        {topic?.unit && (
          <div className="fld">
            <label className="label" htmlFor="fc-res">
              Сколько сделал · {topic.unit}
            </label>
            <input id="fc-res" className="field" inputMode="decimal" placeholder="Например, 12" value={result} onChange={(e) => setResult(e.target.value)} />
          </div>
        )}
        <div className="fld">
          <label className="label" htmlFor="fc-und">
            Что понял
          </label>
          <textarea id="fc-und" className="field" rows={3} maxLength={2000} placeholder="Одной-двумя фразами — попадёт в заметки" value={understood} onChange={(e) => setUnderstood(e.target.value)} />
        </div>
        <div className="fld">
          <label className="label" htmlFor="fc-qs">
            Что осталось непонятным
          </label>
          <textarea id="fc-qs" className="field" rows={2} placeholder="Каждый вопрос — с новой строки" value={questions} onChange={(e) => setQuestions(e.target.value)} />
        </div>
        <p className="fc-hint" role={lines(questions).length > 10 ? 'alert' : undefined}>
          {lines(questions).length > 10 ? 'За раз — до 10 вопросов: уберите лишние строки.' : 'Все поля можно оставить пустыми.'}
        </p>
        <button className="btn btn-primary fc-start" type="submit" disabled={busy || lines(questions).length > 10}>
          Сохранить
        </button>
      </form>
    </Sheet>
  );
}

function RetroSheet(p: { topics: FocusTopic[]; topicId: string | null; today: string; busy: boolean; onClose: () => void; onSave: (b: Record<string, unknown>) => void }) {
  const [topic, setTopic] = useState(p.topicId ?? '');
  const [day, setDay] = useState(p.today);
  const [minutes, setMinutes] = useState('45');
  const [result, setResult] = useState('');
  const [understood, setUnderstood] = useState('');
  const unit = p.topics.find((t) => t.id === topic)?.unit;
  return (
    <Sheet title="Сессия задним числом" onClose={p.onClose}>
      <form
        className="fc-form"
        onSubmit={(e) => {
          e.preventDefault();
          p.onSave({ topic_id: topic || null, day, minutes: Math.round(Number(minutes)), result: unit ? result || undefined : undefined, understood: understood.trim() || undefined });
        }}
      >
        <div className="fld">
          <label className="label" htmlFor="fr-topic">
            Направление
          </label>
          <select id="fr-topic" className="field" value={topic} onChange={(e) => setTopic(e.target.value)}>
            {p.topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
            <option value="">Без направления</option>
          </select>
        </div>
        <div className="fc-two">
          <div className="fld">
            <label className="label" htmlFor="fr-day">
              День
            </label>
            <input id="fr-day" className="field" type="date" max={p.today} value={day} onChange={(e) => setDay(e.target.value)} required />
          </div>
          <div className="fld">
            <label className="label" htmlFor="fr-min">
              Чистых минут
            </label>
            <input id="fr-min" className="field" inputMode="numeric" type="number" min={1} max={720} value={minutes} onChange={(e) => setMinutes(e.target.value)} required />
          </div>
        </div>
        {unit && (
          <div className="fld">
            <label className="label" htmlFor="fr-res">
              Сколько сделал · {unit}
            </label>
            <input id="fr-res" className="field" inputMode="decimal" value={result} onChange={(e) => setResult(e.target.value)} />
          </div>
        )}
        <div className="fld">
          <label className="label" htmlFor="fr-und">
            Что понял
          </label>
          <textarea id="fr-und" className="field" rows={2} maxLength={2000} value={understood} onChange={(e) => setUnderstood(e.target.value)} />
        </div>
        <button className="btn btn-primary fc-start" type="submit" disabled={p.busy}>
          Добавить
        </button>
      </form>
    </Sheet>
  );
}

function ExplainSheet({ q, busy, onClose, onSave }: { q: FocusQuestion; busy: boolean; onClose: () => void; onSave: (t: string) => void }) {
  const [t, setT] = useState('');
  return (
    <Sheet title="Как понял" onClose={onClose}>
      <form
        className="fc-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (t.trim()) onSave(t.trim());
        }}
      >
        <p className="fc-qtext">{q.text}</p>
        <div className="fld">
          <label className="label" htmlFor="fe-t">
            Объясните своими словами
          </label>
          <textarea id="fe-t" className="field" rows={4} maxLength={2000} required value={t} onChange={(e) => setT(e.target.value)} placeholder="Как объяснили бы другу — это станет конспектом в заметках" />
        </div>
        <button className="btn btn-primary fc-start" type="submit" disabled={busy || !t.trim()}>
          Понял — закрыть вопрос
        </button>
      </form>
    </Sheet>
  );
}

function EditSheet(p: { s: FocusSession; topic: FocusTopic | null; busy: boolean; onClose: () => void; onSave: (b: Record<string, unknown>) => void; onDelete: () => void }) {
  const [minutes, setMinutes] = useState(p.s.clean_sec >= 30 ? String(Math.round(p.s.clean_sec / 60)) : '');
  const [result, setResult] = useState(p.s.result === null ? '' : String(p.s.result));
  const [del, setDel] = useState(false);
  return (
    <Sheet title={p.topic?.title ?? 'Сессия'} onClose={p.onClose}>
      <form
        className="fc-form"
        onSubmit={(e) => {
          e.preventDefault();
          const start = p.s.clean_sec >= 30 ? String(Math.round(p.s.clean_sec / 60)) : '';
          // Минуты — только если их поменяли: иначе округление сдвинуло бы конец сессии.
          p.onSave({ ...(minutes !== start || p.s.auto_closed ? { minutes: Math.round(Number(minutes)) } : {}), ...(p.topic?.unit ? { result: result || null } : {}) });
        }}
      >
        <div className="fld">
          <label className="label" htmlFor="fx-min">
            Чистых минут
          </label>
          <input id="fx-min" className="field" type="number" inputMode="numeric" min={1} max={720} value={minutes} onChange={(e) => setMinutes(e.target.value)} required />
        </div>
        {p.topic?.unit && (
          <div className="fld">
            <label className="label" htmlFor="fx-res">
              Сколько сделал · {p.topic.unit}
            </label>
            <input id="fx-res" className="field" inputMode="decimal" value={result} onChange={(e) => setResult(e.target.value)} />
          </div>
        )}
        {p.s.note_id && (
          <Link className="card-link" href={`/notes?open=${p.s.note_id}`} style={{ marginLeft: 0 }}>
            Что понял — заметка <Icon name="arrow" size={16} />
          </Link>
        )}
        <div className="fc-btns">
          <button className="btn btn-ghost" type="button" onClick={() => setDel(true)}>
            <Icon name="trash" size={18} /> Удалить
          </button>
          <button className="btn btn-primary" type="submit" disabled={p.busy}>
            Сохранить
          </button>
        </div>
      </form>
      {del && <Confirm title="Удалить сессию?" text="Её время пропадёт из статистики. Заметка «что понял» останется." action="Удалить" onConfirm={p.onDelete} onCancel={() => setDel(false)} />}
    </Sheet>
  );
}

function TopicsSheet(p: {
  topics: FocusTopic[];
  busy: boolean;
  onClose: () => void;
  onAdd: (t: { title: string; unit: string }) => Promise<boolean>;
  onPatch: (t: FocusTopic, b: Record<string, unknown>) => void;
  onDelete: (t: FocusTopic) => void;
}) {
  const [title, setTitle] = useState('');
  const [unit, setUnit] = useState('');
  const [del, setDel] = useState<FocusTopic | null>(null);
  return (
    <Sheet title="Направления" onClose={p.onClose}>
      <div className="fc-form">
        {p.topics.length > 0 && (
          <ul className="fc-list">
            {p.topics.map((t) => (
              <li key={t.id} className="fc-q">
                <span className="fc-row-main">
                  <b style={t.archived ? { opacity: 0.6 } : undefined}>{t.title}</b>
                  <small className="muted">
                    {t.unit ? `результат — ${t.unit}` : 'без числа'}
                    {t.archived ? ' · в архиве' : ''}
                  </small>
                </span>
                <button className="btn btn-ghost fc-sm" type="button" onClick={() => p.onPatch(t, { archived: !t.archived })}>
                  {t.archived ? 'Вернуть' : 'В архив'}
                </button>
                <button className="icon-btn bare" type="button" aria-label={`Удалить «${t.title}»`} onClick={() => setDel(t)}>
                  <Icon name="trash" size={18} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (title.trim() && (await p.onAdd({ title: title.trim(), unit: unit.trim() }))) {
              setTitle('');
              setUnit('');
            }
          }}
        >
          <div className="fc-two">
            <div className="fld">
              <label className="label" htmlFor="ft-t">
                Новое направление
              </label>
              <input id="ft-t" className="field" maxLength={40} placeholder="Японский" value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="fld">
              <label className="label" htmlFor="ft-u">
                Единица результата
              </label>
              <input id="ft-u" className="field" maxLength={20} placeholder="слова (можно пусто)" value={unit} onChange={(e) => setUnit(e.target.value)} />
            </div>
          </div>
          <div className="fc-chips" style={{ margin: '4px 0 12px' }}>
            {TOPIC_TEMPLATES.map((t) => (
              <button
                key={t.title}
                type="button"
                className="chip"
                onClick={() => {
                  setTitle(t.title);
                  setUnit(t.unit);
                }}
              >
                {t.title}
              </button>
            ))}
          </div>
          <button className="btn btn-primary fc-start" type="submit" disabled={p.busy || !title.trim()}>
            Добавить
          </button>
        </form>
      </div>
      {del && (
        <Confirm
          title={`Удалить «${del.title}»?`}
          text="Часы и вопросы останутся — без направления. Чтобы просто убрать из выбора, отправьте в архив."
          action="Удалить"
          onConfirm={() => {
            p.onDelete(del);
            setDel(null);
          }}
          onCancel={() => setDel(null)}
        />
      )}
    </Sheet>
  );
}
