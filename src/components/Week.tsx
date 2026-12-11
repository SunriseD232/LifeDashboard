'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { money } from '@/lib/currencies';
import { localDay, plural } from '@/lib/dates';
import { addDays, weekday } from '@/lib/recur';
import { useApp } from './AppShell';
import { Icon } from './icons';

interface Summary {
  from: string;
  to: string;
  title: string;
  tasks: { done: number; reminders: number; best_day: string | null } | null;
  money: { spend: number; prev: number; change: number | null; top: string | null; top_minor: number; need_no: number; currency: string } | null;
  gym: { count: number; records: number; prev: number } | null;
  kitchen: { bought: number } | null;
}

const WD_IN = ['в воскресенье', 'в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу'];

/** Итоги недели: по разделу на карточку, пустые разделы не показываем. Листаем недели стрелками. */
export default function Week() {
  const { toast } = useApp();
  const [day, setDay] = useState(localDay());
  const [s, setS] = useState<Summary | null>(null);
  useEffect(() => {
    let stop = false;
    api<Summary>(`week?day=${day}`)
      .then((r) => !stop && setS(r))
      .catch((e) => toast((e as Error).message));
    return () => {
      stop = true;
    };
  }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  const today = localDay();
  const current = s ? today >= s.from && today <= s.to : true;
  const empty = s && !s.tasks && !s.money && !s.gym && !s.kitchen;
  const big = { fontSize: 'calc(28px * var(--fs))', fontWeight: 800, lineHeight: 1.1 } as const;
  const sub = { margin: 0, color: 'var(--muted)', fontSize: 'calc(14px * var(--fs))' } as const;

  return (
    <>
      <div className="page-head">
        <h1 className="h1 display" style={{ flex: 1 }}>
          Итоги недели
        </h1>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 760 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="icon-btn bare" type="button" aria-label="Прошлая неделя" onClick={() => setDay(addDays(s?.from ?? day, -7))}>
            <Icon name="back" />
          </button>
          <b style={{ flex: 1, textAlign: 'center' }}>{s?.title ?? '…'}</b>
          <button className="icon-btn bare" type="button" aria-label="Следующая неделя" disabled={current} style={{ transform: 'scaleX(-1)' }} onClick={() => setDay(addDays(s!.to, 1))}>
            <Icon name="back" />
          </button>
        </div>
        {empty && <p style={sub}>За эту неделю записей нет.</p>}
        {s?.tasks && (
          <section className="card">
            <h2 className="card-title display">
              <Icon name="tasks" /> Дела
            </h2>
            <div style={big}>{s.tasks.done + s.tasks.reminders}</div>
            <p style={sub}>
              сделано: {plural(s.tasks.done, 'задача', 'задачи', 'задач')}, {plural(s.tasks.reminders, 'напоминание', 'напоминания', 'напоминаний')}
              {s.tasks.best_day && ` · больше всего ${WD_IN[weekday(s.tasks.best_day)]}`}
            </p>
          </section>
        )}
        {s?.money && (
          <section className="card">
            <h2 className="card-title display">
              <Icon name="wallet" /> Деньги
            </h2>
            <div style={big}>{money(s.money.spend, s.money.currency, { whole: true })}</div>
            <p style={sub}>
              {s.money.change !== null && `${s.money.change > 0 ? '+' : ''}${s.money.change}% к прошлой неделе`}
              {s.money.top && ` · больше всего — ${s.money.top}, ${money(s.money.top_minor, s.money.currency, { whole: true })}`}
            </p>
            {s.money.need_no > 0 && <p style={sub}>«Можно было без»: {money(s.money.need_no, s.money.currency, { whole: true })}</p>}
            <Link className="card-link" href="/money/report" style={{ marginLeft: 0 }}>
              Отчёт <Icon name="arrow" size={16} />
            </Link>
          </section>
        )}
        {s?.gym && (
          <section className="card">
            <h2 className="card-title display">
              <Icon name="dumbbell" /> Тренировки
            </h2>
            <div style={big}>{s.gym.count}</div>
            <p style={sub}>
              {s.gym.records ? plural(s.gym.records, 'рекорд', 'рекорда', 'рекордов') : 'без новых рекордов'}
              {s.gym.prev !== s.gym.count && ` · на прошлой неделе — ${s.gym.prev}`}
            </p>
          </section>
        )}
        {s?.kitchen && (
          <section className="card">
            <h2 className="card-title display">
              <Icon name="pot" /> Кухня
            </h2>
            <p style={sub}>Из чеков в «Дома» — {plural(s.kitchen.bought, 'продукт', 'продукта', 'продуктов')}.</p>
          </section>
        )}
      </div>
    </>
  );
}
