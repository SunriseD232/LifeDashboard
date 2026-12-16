'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useRef, useState } from 'react';
import { arrange, HELP, HOME, type NavPref, type Section } from '@/lib/nav';
import { activeIndex, GYM_BAR, KITCHEN_BAR, MONEY_BAR, MONEY_HOME, type BarItem } from '@/lib/superapp';
import { Icon } from './icons';
import { useModalFocus } from './useModalFocus';

/** Вкладки разделов в меню: «Кухня» — Дома / Купить / Готовить и т. д. */
const MONEY_MORE: BarItem = { href: '/money/settings', label: 'Ещё', icon: 'dots' };
export const SUBTABS: Record<string, BarItem[]> = {
  '/kitchen': KITCHEN_BAR.slice(1),
  '/workouts': GYM_BAR.slice(1),
  '/money': [...MONEY_BAR.slice(1), MONEY_MORE],
};

/**
 * Телефон: кнопка «☰» слева сверху и меню со всеми разделами и их вкладками.
 * Нижнего меню с разделами больше нет — внизу только «+».
 */
export default function NavMenu({
  nav,
  noMoney,
  badges,
  onSearch,
}: {
  nav: NavPref[] | null | undefined;
  noMoney?: boolean;
  badges?: Record<string, number>;
  onSearch?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  // Перешли (в том числе на другую вкладку того же экрана) — меню закрываем.
  useEffect(() => setOpen(false), [path, search]);
  // Главная и настройки — без цветной шапки: кнопка светлая.
  const plain = path === '/' || path === '/settings' || path.startsWith('/settings/') || path.startsWith('/kitchen/');
  return (
    <>
      <button className={`menu-btn${plain ? ' plain' : ''}`} type="button" aria-label="Все разделы" aria-expanded={open} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="menu" size={22} strokeWidth={2.2} />
      </button>
      {open && <Drawer nav={nav} noMoney={noMoney} badges={badges} onSearch={onSearch} path={path} search={search} onClose={() => setOpen(false)} />}
    </>
  );
}

function Drawer({
  nav,
  noMoney,
  badges,
  onSearch,
  path,
  search,
  onClose,
}: {
  nav: NavPref[] | null | undefined;
  noMoney?: boolean;
  badges?: Record<string, number>;
  onSearch?: () => void;
  path: string;
  search: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useModalFocus(ref, onClose);
  useEffect(() => {
    (ref.current?.querySelector<HTMLElement>('.drawer-list [aria-current="page"]') ?? ref.current?.querySelector<HTMLElement>('.drawer-list a'))?.focus();
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const list = arrange(nav);
  const sections = [HOME, ...list.visible, ...(noMoney ? [] : [MONEY_HOME as Section]), ...HELP] as Section[];
  const settings = path === '/settings' || path.startsWith('/settings/');
  const here = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));

  return (
    <div className="drawer-scrim" onClick={onClose}>
      <div ref={ref} className="drawer" role="dialog" aria-modal="true" aria-label="Все разделы" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <b className="display">Разделы</b>
          <button className="icon-btn bare" type="button" aria-label="Закрыть" onClick={onClose}>
            <Icon name="x" size={20} />
          </button>
        </div>
        {onSearch && (
          <button
            className="drawer-search"
            type="button"
            onClick={() => {
              onClose();
              onSearch();
            }}
          >
            <Icon name="search" size={18} />
            Поиск
          </button>
        )}
        <nav aria-label="Разделы приложения" className="drawer-list" onClick={(e) => (e.target as HTMLElement).closest('a') && onClose()}>
          {sections.map((s) => {
            const tabs = SUBTABS[s.href];
            const act = tabs ? activeIndex(tabs, path, search) : -1;
            const n = badges?.[s.href] ?? 0;
            return (
              <Fragment key={s.href}>
                {s.group && (!list.custom || HELP.includes(s)) && <div className="drawer-sep">{s.group}</div>}
                <Link className="drawer-item" href={tabs ? tabs[0].href.split('?')[0] : s.href} aria-current={here(s.href) && act < 0 ? 'page' : undefined} data-here={here(s.href) || undefined}>
                  <Icon name={s.icon} />
                  <span style={{ flex: 1 }}>{s.label}</span>
                  {n > 0 && (
                    <span className="badge" aria-label={`${n} на сегодня`}>
                      {n}
                    </span>
                  )}
                </Link>
                {tabs && (
                  <div className="drawer-tabs" role="group" aria-label={s.label}>
                    {tabs.map((t, i) => (
                      <Link key={t.href} href={t.href} aria-current={i === act ? 'page' : undefined}>
                        {t.label}
                      </Link>
                    ))}
                  </div>
                )}
              </Fragment>
            );
          })}
          <div className="drawer-sep" />
          <Link className="drawer-item" href="/settings" aria-current={settings ? 'page' : undefined}>
            <Icon name="settings" />
            <span style={{ flex: 1 }}>Настройки</span>
          </Link>
        </nav>
      </div>
    </div>
  );
}
