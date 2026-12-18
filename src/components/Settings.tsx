'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useApp } from './AppShell';
import PushPanel from './PushPanel';
import NotifyChannels from './NotifyChannels';
import { Icon } from './icons';
import { CityPicker } from './Weather';
import { AppearancePicker } from './ThemeToggle';
import { parseHub } from '@/lib/hub';
import { api } from '@/lib/api';

// Старые ссылки на вкладки (?tab=…) и якоря (#set-…) — теперь отдельные экраны.
const OLD_TABS: Record<string, string> = { home: '/settings/home', menu: '/settings/menu', family: '/settings/family', account: '/settings' };
const OLD_HASH: Record<string, string> = {
  'set-push': '/settings/notify',
  'set-rhythm': '/settings/rhythm',
  'set-weather': '/settings/weather',
  'set-theme': '/settings/look',
  'set-family': '/settings/family',
  'set-holidays': '/settings/calendar',
  'set-cal': '/settings/calendar',
  'set-widget': '/settings/widgets',
};

const plural = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'человек' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'человека' : 'человек');

/**
 * Настройки — одна страница, без вкладок: то, что нельзя поменять на месте.
 * Плитки и нижнее меню главной — кнопкой на главной (/settings/home),
 * разделы меню — в «Ещё» (/settings/menu), время по умолчанию можно
 * поставить и прямо в окне задачи.
 */
/** Уведомления: push, Telegram, будильники. */
export function NotifyCard() {
  const { toast } = useApp();
  return (
    <section className="card" aria-labelledby="set-push">
      <h2 className="card-title display" id="set-push">
        <Icon name="bell" />
        Уведомления
      </h2>
      <PushPanel toast={toast} />
      <NotifyChannels toast={toast} />
    </section>
  );
}

export function WeatherCard() {
  const { data } = useApp();
  const s = data.settings;
  const [changingCity, setChangingCity] = useState(!s.city);
  return (
    <section className="card" aria-labelledby="set-weather">
      <h2 className="card-title display" id="set-weather">
        <Icon name="partly" />
        Погода
      </h2>
      {s.city && !changingCity ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span style={{ flex: 1 }}>
            Город: <b>{s.city}</b>
          </span>
          <button className="btn btn-ghost" type="button" onClick={() => setChangingCity(true)}>
            Сменить
          </button>
        </div>
      ) : (
        <CityPicker onPicked={() => setChangingCity(false)} />
      )}
    </section>
  );
}

export function ThemeCard() {
  return (
    <section className="card" aria-labelledby="set-theme">
      <h2 className="card-title display" id="set-theme">
        <Icon name="moon" />
        Оформление
      </h2>
      <p className="set-hint" style={{ margin: 0, fontSize: 'calc(14px * var(--fs))', color: 'var(--muted)' }}>
        Только на этом устройстве: на телефоне и компьютере можно по-разному.
      </p>
      <AppearancePicker />
    </section>
  );
}

/** Строка списка настроек: цветной значок, название, текущее значение, стрелка. */
function Row({ href, icon, color, title, sub, value }: { href: string; icon: string; color: string; title: string; sub?: string; value?: string }) {
  return (
    <Link className="set-item" href={href}>
      <span className="nrow-ic" style={{ background: color }} aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <span className="set-item-t">
        <b>{title}</b>
        {sub && <small>{sub}</small>}
      </span>
      {value && <span className="set-item-v">{value}</span>}
      <span className="set-item-go" aria-hidden="true">
        ›
      </span>
    </Link>
  );
}

/**
 * Настройки — список разделов, каждый на своём экране (/settings/<раздел>):
 * раньше всё было одной длинной страницей. Здесь — только переключатель
 * «под время суток» и аккаунт.
 */
export default function Settings() {
  const { data, logout, replayOnboarding, mutate } = useApp();
  const s = data.settings;
  const params = useSearchParams();
  const router = useRouter();
  const old = params.get('tab');
  useEffect(() => {
    if (old && OLD_TABS[old]) router.replace(OLD_TABS[old]);
    const hash = typeof window !== 'undefined' ? window.location.hash.slice(1) : '';
    if (OLD_HASH[hash]) router.replace(OLD_HASH[hash]);
  }, [old, router]);

  const hub = parseHub(data.settings.hub);
  const setByTime = (on: boolean) => {
    const next = { ...hub, byTime: on };
    mutate(
      (d) => ({ ...d, settings: { ...d.settings, hub: next } }),
      () => api('settings', 'PATCH', { hub: next }),
    );
  };
  const hh = data.household;
  const sub = hh ? `семья «${hh.name}» · ${hh.members.length} ${plural(hh.members.length)}` : '';
  const quiet = s.quiet_from && s.quiet_to ? `тихо ${s.quiet_from}–${s.quiet_to}` : undefined;

  return (
    <>
      <div className="page-head settings-head">
        <span className="set-avatar" aria-hidden="true">
          {(data.login || '?').charAt(0).toUpperCase()}
        </span>
        <div className="set-head-t">
          <h1 className="h1 display">Настройки</h1>
          {sub && <div className="set-sub">{sub}</div>}
        </div>
      </div>

      <div className="settings-col set-index">
        <section className="card set-group" aria-labelledby="set-g-day">
          <h2 className="card-title display" id="set-g-day">
            День
          </h2>
          <Row href="/settings/notify" icon="bell" color="var(--sec-tasks)" title="Уведомления" sub="push, Telegram, будильники" />
          <Row href="/settings/rhythm" icon="clock" color="var(--sec-gym)" title="Ритм дня" sub="время по умолчанию, сводка, тихие часы" value={quiet} />
          <Row href="/settings/weather" icon="partly" color="var(--sec-kitchen)" title="Погода" value={s.city ?? 'город не выбран'} />
          <Row href="/settings/calendar" icon="calendar" color="var(--sec-vacations)" title="Календарь и праздники" sub="подписка для Календаря, выходные" />
        </section>

        <section className="card set-group" aria-labelledby="set-g-home">
          <h2 className="card-title display" id="set-g-home">
            Главная и разделы
          </h2>
          <label className="set-item set-switch">
            <span className="nrow-ic" style={{ background: 'var(--sec-home)' }} aria-hidden="true">
              <Icon name="sun" size={18} />
            </span>
            <span className="set-item-t">
              <b>Подстраивать под время суток</b>
              <small>утром дела и зал, вечером ужин</small>
            </span>
            <input type="checkbox" role="switch" checked={hub.byTime} onChange={(e) => setByTime(e.target.checked)} />
            <span className="set-sw" aria-hidden="true" />
          </label>
          <Row href="/settings/home" icon="home" color="var(--sec-tasks)" title="Плитки и быстрые действия" />
          <Row href="/settings/menu" icon="list" color="var(--sec-lists)" title="Разделы меню" sub="порядок и скрытые" />
          <Row href="/money/settings" icon="wallet" color="var(--sec-money)" title="Деньги" sub="валюты, категории, что показывать" />
          <Row href="/settings/look" icon="moon" color="var(--sec-notes)" title="Оформление" sub="тема, гамма, размер текста" />
        </section>

        <section className="card set-group" aria-labelledby="set-g-out">
          <h2 className="card-title display" id="set-g-out">
            Вместе и на телефоне
          </h2>
          <Row href="/settings/family" icon="users" color="var(--sec-vacations)" title="Семья" value={hh ? hh.name : 'нет'} />
          <Row href="/settings/widgets" icon="monitor" color="var(--sec-money)" title="Виджеты на телефоне" sub="дела и операции на экране iPhone или Android" />
          <Row href="/settings/siri" icon="mic" color="var(--sec-tasks)" title="Siri и «Команды»" sub="трата, дело или фокус одной фразой" />
        </section>

        <section className="card set-group" aria-labelledby="set-account">
          <h2 className="card-title display" id="set-account">
            Аккаунт и помощь
          </h2>
          <div className="set-item set-item-static">
            <span className="nrow-ic" style={{ background: 'var(--sec-more)' }} aria-hidden="true">
              {(data.login || '?').charAt(0).toUpperCase()}
            </span>
            <span className="set-item-t">
              <b style={{ overflowWrap: 'anywhere' }}>{data.login}</b>
              <small>вы вошли</small>
            </span>
          </div>
          <Row href="/guide" icon="help" color="var(--sec-more)" title="Как пользоваться" />
          <Row href="/support" icon="chat" color="var(--sec-more)" title="Написать в поддержку" />
          <button className="set-item" type="button" onClick={replayOnboarding}>
            <span className="nrow-ic" style={{ background: 'var(--sec-more)' }} aria-hidden="true">
              <Icon name="reset" size={18} />
            </span>
            <span className="set-item-t">
              <b>Пройти знакомство заново</b>
            </span>
          </button>
          <button className="set-item set-item-danger" type="button" onClick={logout}>
            <span className="nrow-ic" style={{ background: 'var(--danger)' }} aria-hidden="true">
              <Icon name="logout" size={18} />
            </span>
            <span className="set-item-t">
              <b>Выйти</b>
            </span>
          </button>
        </section>
      </div>
    </>
  );
}
