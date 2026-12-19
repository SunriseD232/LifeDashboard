'use client';

import { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from './AppShell';
import { Icon } from './icons';
import PushPanel from './PushPanel';
import NotifyChannels from './NotifyChannels';
import Link from 'next/link';
import { InviteList } from './Family';
import Setup from './Setup';
import { SETUP_SEEN } from '@/lib/setup';
import { useModalFocus } from './useModalFocus';
import { CityPicker } from './Weather';

const EXAMPLES = ['Позвонить маме', 'Записаться к врачу', 'Купить продукты'];

/**
 * Знакомство при первом входе: что нужно (разделы и их порядок) → город →
 * уведомления (push, Telegram, будильники) → как тут ходить → первое дело. Каждый шаг можно пропустить; после — больше
 * не показываем (user_settings.onboarded). Пройти заново — из настроек
 * и справки (onClose — закрыть такой повтор).
 */
export default function Onboarding({ onClose }: { onClose?: () => void }) {
  const { data, reload, toast } = useApp();
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLHeadingElement>(null);
  useModalFocus(box);
  // Новый шаг — фокус на его заголовок: диктор прочтёт, о чём шаг.
  useEffect(() => head.current?.focus(), [step]);

  const finish = async () => {
    try {
      // «Что вам нужно?» — тоже часть знакомства: отдельным окном его уже не покажем.
      await api('settings', 'PATCH', { onboarded: true, tour_seen: [...new Set([...data.settings.tour_seen, SETUP_SEEN])] });
    } catch {
      /* не страшно: покажем ещё раз в следующий вход */
    }
    await reload();
    onClose?.();
  };

  const addFirst = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      await api('tasks', 'POST', { title: title.trim() });
      toast('Первая задача добавлена');
      await finish();
    } catch (err) {
      toast((err as Error).message);
      setBusy(false);
    }
  };

  const steps = [
    {
      icon: 'settings',
      title: 'Что вам нужно?',
      text: 'Отметьте нужное и поставьте по порядку стрелками — так будут меню и главная. Лишнее спрячем, вернуть можно в «Настройках».',
      body: <Setup markSeen={false} onDone={() => setStep(1)} />,
      // Своя кнопка «Сохранить и дальше»; «Пропустить» оставит как есть.
      done: false,
    },
    {
      icon: 'partly',
      title: 'Где вы живёте?',
      text: 'Покажу погоду и подскажу, когда взять зонт.',
      body: <CityPicker onPicked={() => setStep(2)} />,
      done: !!data.settings.city,
    },
    {
      icon: 'bell',
      title: 'Напоминать вовремя',
      text: 'Включите уведомления — напоминания придут, даже когда приложение закрыто. Push мало заметен — добавьте Telegram или будильник.',
      body: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <PushPanel toast={toast} />
          <NotifyChannels toast={toast} />
        </div>
      ),
      done: true,
    },
    {
      icon: 'menu',
      title: 'Как тут всё устроено',
      text: 'Главное за полминуты — дальше разберётесь по ходу.',
      body: (
        <ul className="ob-how">
          <li>
            <Icon name="menu" size={20} />
            <span>
              <b>«☰» слева сверху</b> — все разделы. На телефоне — ещё и свайпом от левого края.
            </span>
          </li>
          <li>
            <Icon name="plus" size={20} />
            <span>
              <b>«+» внизу</b> — записать что угодно одной строкой: «завтра в 9 врач», «кофе 300», «купить молоко».
            </span>
          </li>
          <li>
            <Icon name="check" size={20} />
            <span>
              <b>Свайп по строке</b> вправо — «Сделано», влево — перенести или удалить.
            </span>
          </li>
          <li>
            <Icon name="help" size={20} />
            <span>
              Остальное подскажу в каждом разделе. Всё сразу — в{' '}
              <Link href="/guide" onClick={() => void finish()}>
                «Как пользоваться»
              </Link>
              .
            </span>
          </li>
        </ul>
      ),
      done: true,
    },
    {
      icon: 'tasks',
      title: 'Первое дело',
      text: 'Что нужно не забыть? Напишите — дальше разберётесь по ходу.',
      body: (
        <form onSubmit={addFirst} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label className="sr-only" htmlFor="ob-task">
            Первое дело
          </label>
          <input id="ob-task" className="field" maxLength={200} placeholder="Например, «Позвонить маме»" value={title} onChange={(e) => setTitle(e.target.value)} />
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {EXAMPLES.map((x) => (
              <button key={x} type="button" className="chip" onClick={() => setTitle(x)}>
                {x}
              </button>
            ))}
          </div>
          <button className="btn btn-primary" type="submit" disabled={busy || !title.trim()}>
            <Icon name="plus" size={18} />
            Добавить и начать
          </button>
        </form>
      ),
      done: false,
    },
  ];
  const s = steps[step];
  const last = step === steps.length - 1;

  return (
    <div className="onboarding" role="dialog" aria-modal="true" aria-labelledby="ob-title">
      <div ref={box} className="onboarding-box">
        <div className="onboarding-top">
          <span className="sr-only">{`Шаг ${step + 1} из ${steps.length}`}</span>
          <div className="onboarding-dots" aria-hidden="true">
            {steps.map((_, i) => (
              <i key={i} data-on={i <= step || undefined} />
            ))}
          </div>
          <button className="add-line" type="button" onClick={finish} style={{ padding: 0 }}>
            Пропустить всё
          </button>
        </div>
        <span className="empty-icon" aria-hidden="true">
          <Icon name={s.icon} size={26} />
        </span>
        <h1 ref={head} id="ob-title" tabIndex={-1} className="display" style={{ margin: 0, fontSize: 'calc(26px * var(--fs))', outline: 'none' }}>
          {s.title}
        </h1>
        <p style={{ margin: 0, color: 'var(--muted)' }}>{s.text}</p>
        {/* Позвали в семью ещё до первого входа — ответить сразу. */}
        {step === 0 && <InviteList />}
        {s.body}
        <div style={{ display: 'flex', gap: 8, marginTop: 'auto' }}>
          {step > 0 && (
            <button className="btn btn-ghost" type="button" onClick={() => setStep(step - 1)}>
              Назад
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button className={`btn ${s.done && !last ? 'btn-primary' : 'btn-ghost'}`} type="button" onClick={() => (last ? finish() : setStep(step + 1))}>
            {last ? 'Пропустить' : s.done ? 'Дальше' : 'Пропустить'}
          </button>
        </div>
      </div>
    </div>
  );
}
