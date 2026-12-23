'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { plural } from '@/lib/dates';
import { firstMonth, heatLevel, heatSummary, heatWeeks, monthOf, type HeatDays, type HeatSteps } from '@/lib/heat';
import { addMonths } from '@/lib/recur';
import { Icon } from './icons';
import { dayHead, monthTitle } from './MiniCalendar';

const WD = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

/**
 * Месяц квадратиками, как на GitHub: столбцы — недели, строки — дни недели.
 * Один и тот же у «Тренировок» и «Фокуса» — отличаются только цвет (color)
 * и единица (fmt); на Главной (tile) — ещё заголовок со ссылкой в раздел. Листается стрелками и свайпом, нажали день — подпись внизу.
 */
export default function MonthHeat({
  id,
  title = 'Активность',
  icon,
  href,
  tile,
  color,
  days,
  steps,
  today,
  fmt,
  activeLabel = 'Активных',
  bestLabel = 'Лучший день',
}: {
  id: string;
  title?: string;
  icon?: string;
  /** Заголовок — ссылка в раздел. */
  href?: string;
  /** Плитка Главной, а не карточка раздела. */
  tile?: boolean;
  color: string;
  days: HeatDays;
  steps: HeatSteps;
  today: string;
  fmt: (v: number) => string;
  activeLabel?: string;
  bestLabel?: string;
}) {
  const last = monthOf(today);
  const first = firstMonth(days, today);
  // null — текущий месяц: в полночь 1-го числа перелистнётся сам.
  const [picked, setPicked] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  // День под клавиатурным фокусом: Tab после стрелок выходит из сетки, а не прыгает на «сегодня».
  const [at, setAt] = useState<string | null>(null);
  // Начало свайпа — в ref: конец жеста может прийти раньше перерисовки.
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  const month = picked ?? last;
  const sum = heatSummary(days, month, today);
  const weeks = heatWeeks(month);
  const canPrev = month > first;
  const canNext = month < last;
  const go = (n: 1 | -1) => {
    if (n < 0 ? !canPrev : !canNext) return;
    const m = monthOf(addMonths(`${month}-01`, n));
    setPicked(m === last ? null : m);
    setSel(null);
    setAt(null);
  };
  const said = (day: string) => {
    const v = days.get(day);
    return `${dayHead(day, today)} — ${v === undefined ? 'ничего' : fmt(v)}`;
  };
  // Одна остановка Tab: день под фокусом, выбранный, иначе сегодня, иначе первое число.
  const stop = at ?? sel ?? (month === last ? today : `${month}-01`);

  return (
    <section
      className={tile ? 'hub-tile wide heat' : 'card heat'}
      style={{ '--heat': color } as React.CSSProperties}
      aria-labelledby={id}
      onTouchStart={(e) => {
        touch.current = e.touches.length > 1 ? null : { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp };
      }}
      onTouchCancel={() => {
        touch.current = null;
      }}
      onTouchEnd={(e) => {
        const from = touch.current;
        touch.current = null;
        if (!from) return;
        const dx = e.changedTouches[0].clientX - from.x;
        const dy = e.changedTouches[0].clientY - from.y;
        // Дольше 0,4 с — это не свайп: на Главной так перетаскивают плитку.
        if (e.timeStamp - from.t > 400) return;
        if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) go(dx < 0 ? 1 : -1);
      }}
    >
      <div className="heat-head">
        <h2 id={id} className="card-title display">
          {href ? (
            <Link href={href}>
              {icon && <Icon name={icon} size={18} />}
              {title}
            </Link>
          ) : (
            title
          )}
        </h2>
        <div className="heat-nav">
          <button className="icon-btn bare" type="button" aria-label="Предыдущий месяц" aria-disabled={!canPrev} onClick={() => go(-1)}>
            <Icon name="back" size={16} />
          </button>
          <span aria-live="polite">{monthTitle(`${month}-01`)}</span>
          <button className="icon-btn bare" type="button" aria-label="Следующий месяц" aria-disabled={!canNext} onClick={() => go(1)} style={{ transform: 'scaleX(-1)' }}>
            <Icon name="back" size={16} />
          </button>
        </div>
      </div>

      <div className="heat-body">
        <div className="heat-chart">
          <div className="heat-wd" aria-hidden="true">
            {WD.map((w) => (
              <span key={w}>{w}</span>
            ))}
          </div>
          {/* ↑/↓ — на день, ←/→ — на неделю. */}
          <div
            className="heat-grid"
            role="group"
            aria-label="Дни месяца"
            onKeyDown={(e) => {
              const step = ({ ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 } as Record<string, number>)[e.key];
              const btns = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
              const i = btns.indexOf(e.target as HTMLButtonElement);
              if (!step || i < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
              e.preventDefault();
              btns[i + step]?.focus();
            }}
          >
            {weeks.flat().map((day, i) => {
              if (!day) return <span key={i} />;
              if (day > today) return <span key={i} className="heat-d future" />;
              const label = said(day);
              return (
                <button
                  key={i}
                  type="button"
                  className="heat-d"
                  data-level={heatLevel(days.get(day), steps)}
                  data-today={day === today || undefined}
                  aria-pressed={day === sel}
                  aria-label={label}
                  title={label}
                  tabIndex={day === stop ? 0 : -1}
                  onFocus={() => setAt(day)}
                  onClick={() => setSel(day === sel ? null : day)}
                />
              );
            })}
          </div>
        </div>
        <dl className="heat-sum">
          <div>
            <dt>Всего</dt>
            <dd>{sum.active ? fmt(sum.total) : '—'}</dd>
          </div>
          <div>
            <dt>{activeLabel}</dt>
            <dd>{plural(sum.active, 'день', 'дня', 'дней')}</dd>
          </div>
          <div>
            <dt>{bestLabel}</dt>
            <dd>{sum.active ? fmt(sum.best) : '—'}</dd>
          </div>
        </dl>
      </div>

      <div className="heat-foot">
        <span className="heat-pick" role="status">
          {sel ? said(sel) : 'Нажмите на день'}
        </span>
        <span className="heat-legend" aria-hidden="true">
          Меньше
          {[0, 1, 2, 3, 4].map((l) => (
            <i key={l} className="heat-d" data-level={l} />
          ))}
          Больше
        </span>
      </div>
    </section>
  );
}
