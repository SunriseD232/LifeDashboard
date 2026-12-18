'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Fragment } from 'react';
import { arrange, HELP, HOME, type NavPref, type Section } from '@/lib/nav';
import { activeIndex, MONEY_BAR } from '@/lib/superapp';
import { Icon } from '../icons';
import ThemeToggle from '../ThemeToggle';

/** Разделы «Денег» в боковом меню: всё, что на телефоне в нижнем меню и в «Ещё». */
const MONEY_NAV = [
  ...MONEY_BAR.slice(1),
  { href: '/money/recurring', label: 'Регулярные', icon: 'repeat' },
  { href: '/money/debts', label: 'Долги', icon: 'users' },
  { href: '/money/goals', label: 'Цели', icon: 'flag' },
  { href: '/money/settings', label: 'Настройки денег', icon: 'settings' },
];

/**
 * Боковое меню «Денег» на компьютере — как у LifeDashboard: те же разделы
 * в том же порядке, а «Деньги» раскрыты своими пунктами. На телефоне его нет
 * (там нижнее меню).
 */
export default function MoneySide({ nav, login, onSearch }: { nav: NavPref[] | null | undefined; login: string | null; onSearch: () => void }) {
  const path = usePathname();
  const active = activeIndex(MONEY_NAV, path);
  const list = arrange(nav);
  const before = [HOME, ...list.visible.slice(0, list.moneyAt)] as Section[];
  const after = list.visible.slice(list.moneyAt) as Section[];
  const link = (s: Section) => (
    <Link key={s.href} className="nav" href={s.href}>
      <Icon name={s.icon} />
      {s.label}
    </Link>
  );
  return (
    <aside className="side">
      <Link className="brand display" href="/">
        <span className="brand-mark">
          <Icon name="bag" size={20} strokeWidth={2} />
        </span>
        LifeDashboard
      </Link>
      <button className="searchbtn" type="button" onClick={onSearch} style={{ marginTop: 14 }}>
        <Icon name="search" size={18} />
        <span style={{ flex: 1 }}>Поиск</span>
        <kbd>Ctrl K</kbd>
      </button>
      <nav aria-label="Разделы" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {before.map(link)}
        <div className="nav-sep">Деньги</div>
        {MONEY_NAV.map((s, i) => (
          <Link key={s.href} className="nav" href={s.href} aria-current={i === active ? 'page' : undefined}>
            <Icon name={s.icon} />
            {s.label}
          </Link>
        ))}
        {after.length > 0 && <div className="nav-sep" aria-hidden="true" />}
        {after.map(link)}
        {HELP.map((s) => (
          <Fragment key={s.href}>
            {s.group && <div className="nav-sep">{s.group}</div>}
            <Link className="nav" href={s.href}>
              <Icon name={s.icon} />
              {s.label}
            </Link>
          </Fragment>
        ))}
      </nav>
      <div className="side-foot">
        <span className="who">{login ?? ''}</span>
        <Link className="icon-btn bare" href="/settings" aria-label="Настройки" title="Настройки">
          <Icon name="settings" />
        </Link>
        <ThemeToggle />
      </div>
    </aside>
  );
}
