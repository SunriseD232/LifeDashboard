'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { Fragment, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { arrange, HELP, HOME, withMoney, type NavPref, type Section } from '@/lib/nav';
import { activeIndex, GYM_BAR, KITCHEN_BAR, MONEY_BAR, MONEY_HOME, TASKS_BAR, type BarItem } from '@/lib/superapp';
import { Icon } from './icons';
import { useModalFocus } from './useModalFocus';
import { useEdgeSwipe } from '@/lib/edgeSwipe';
import { sectionOf } from '@/lib/theme';

/** Цвет раздела для пункта меню — тот же, что у его шапки и плитки на главной. */
const tint = (href: string): CSSProperties => {
  const sec = href === '/' ? 'home' : (sectionOf(href) ?? 'more');
  return { '--t': `var(--sec-${sec === 'week' ? 'tasks' : sec})` } as CSSProperties;
};

/** Вкладки разделов в меню: «Кухня» — Дома / Купить / Готовить и т. д. */
const MONEY_MORE: BarItem = { href: '/money/settings', label: 'Ещё', icon: 'dots' };
export const SUBTABS: Record<string, BarItem[]> = {
  '/kitchen': KITCHEN_BAR.slice(1),
  '/workouts': GYM_BAR.slice(1),
  '/tasks': TASKS_BAR.slice(1),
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
  // Закрытие — с той же плавностью, что открытие: сначала уезжает, потом убираем.
  // drag — тянут пальцем от левого края (useEdgeSwipe), панель идёт за пальцем.
  const [phase, setPhase] = useState<'open' | 'closing' | 'drag' | null>(null);
  const open = phase === 'open';
  // Открыли свайпом — пункты уже на месте, «лесенку» при отпускании не повторяем.
  const [swiped, setSwiped] = useState(false);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const close = () => {
    setPhase((p) => (p ? 'closing' : null));
    if (timer.current) clearTimeout(timer.current);
    const calm = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    timer.current = setTimeout(() => setPhase(null), calm ? 0 : 200);
  };
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  const paint = (dx: number | null, animate = false) => {
    const panel = document.querySelector<HTMLElement>('.drawer-scrim .drawer');
    const scrim = panel?.parentElement;
    if (!panel || !scrim) return;
    const w = panel.offsetWidth || 1;
    panel.style.transition = scrim.style.transition = animate ? 'transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1), opacity 0.24s ease-out' : 'none';
    if (dx === null) {
      panel.style.transform = scrim.style.opacity = '';
      return;
    }
    const p = Math.min(1, dx / w);
    panel.style.transform = `translateX(${(p - 1) * 100}%)`;
    scrim.style.opacity = String(p);
  };
  useEdgeSwipe({
    enabled: () => !phaseRef.current && !document.querySelector('.sheet-scrim, [aria-modal="true"]'),
    start: () => {
      if (timer.current) clearTimeout(timer.current);
      setSwiped(true);
      setPhase('drag');
    },
    move: (dx) => paint(dx),
    end: (dx, v) => {
      const w = document.querySelector<HTMLElement>('.drawer-scrim .drawer')?.offsetWidth ?? 300;
      if (v > 0.35 || (v > -0.2 && dx > w * 0.4)) {
        // Доезжает до конца, потом инлайн-стили снимаем (до этого класс
        // dragging ещё держит панель за краем — пустой стиль дёрнул бы её туда).
        paint(w, true);
        setPhase('open');
        timer.current = setTimeout(() => paint(null), 260);
      } else {
        paint(0, true);
        timer.current = setTimeout(() => setPhase(null), 240);
      }
    },
  });
  const path = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  // Главная и настройки — без цветной шапки: кнопка светлая.
  const plain = path === '/' || path === '/settings' || path.startsWith('/settings/') || path.startsWith('/kitchen/');
  // Экраны без цветной шапки: под часами — фон страницы, а не цвет раздела.
  useEffect(() => {
    const h = document.documentElement;
    h.classList.toggle('plain-head', plain && path !== '/');
    return () => h.classList.remove('plain-head');
  }, [plain, path]);
  // Пока меню открыто, полоса под часами — цвета меню, а не шапки раздела.
  useEffect(() => {
    const h = document.documentElement;
    h.classList.toggle('drawer-open', !!phase);
    return () => h.classList.remove('drawer-open');
  }, [phase]);
  // Перешли (в том числе на другую вкладку того же экрана) — меню закрываем.
  useEffect(() => close(), [path, search]); // eslint-disable-line react-hooks/exhaustive-deps
  const btn = useRef<HTMLButtonElement>(null);
  useHeadAlign(btn, path);
  return (
    <>
      <button ref={btn} className={`menu-btn${plain ? ' plain' : ''}`} type="button" aria-label="Все разделы" aria-expanded={open} aria-haspopup="dialog" onClick={() => {
          if (timer.current) clearTimeout(timer.current);
          setSwiped(false);
          setPhase('open');
        }}>
        <Icon name="menu" size={22} strokeWidth={2.2} />
      </button>
      {phase && <Drawer closing={phase === 'closing'} dragging={phase === 'drag'} swiped={swiped} nav={nav} noMoney={noMoney} badges={badges} onSearch={onSearch} path={path} search={search} onClose={close} />}
    </>
  );
}

/**
 * «☰» — по центру заголовка экрана: у шапок разная высота (плашки, аватар,
 * строка с датой), и общий отступ сверху ставил кнопку то выше, то ниже.
 * На главной кнопка стоит вровень с кнопками справа — там правило из CSS.
 */
function useHeadAlign(btn: RefObject<HTMLButtonElement>, path: string) {
  useEffect(() => {
    const el = btn.current;
    if (!el || path === '/') {
      if (el) el.style.top = '';
      return;
    }
    let raf = 0;
    const place = () => {
      raf = 0;
      if (getComputedStyle(el).display === 'none') return;
      // По порядку: аватар настроек, верхняя строка идущей тренировки, ссылка «назад» (на подстраницах и рецептах
      // первая строка — она, заголовок ниже и без отступа под «☰»), заголовок.
      const head = ['.settings-head .set-avatar', '.gym-live-bar', '.page > .back-link:first-of-type', 'main h1, .page h1, .m-app h1']
        .map((q) => [...document.querySelectorAll<HTMLElement>(q)].find((h) => h.offsetParent && !h.closest('.drawer, .sheet, .dialog, [role="dialog"]')))
        .find(Boolean);
      if (!head) {
        el.style.top = '';
        return;
      }
      const parent = (el.offsetParent as HTMLElement | null) ?? document.body;
      const pr = parent === document.body ? { top: -window.scrollY } : parent.getBoundingClientRect();
      const r = head.getBoundingClientRect();
      const top = Math.round(r.top + r.height / 2 - el.offsetHeight / 2 - pr.top - (parent === document.body ? 0 : parent.clientTop));
      if (el.style.top !== `${top}px`) el.style.top = `${top}px`;
    };
    const soon = () => {
      if (!raf) raf = requestAnimationFrame(place);
    };
    place();
    const ro = new ResizeObserver(soon);
    ro.observe(document.body);
    const mo = new MutationObserver(soon);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', soon);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', soon);
    };
  }, [btn, path]);
}

function Drawer({
  nav,
  noMoney,
  badges,
  onSearch,
  path,
  search,
  onClose,
  closing,
  dragging,
  swiped,
}: {
  closing?: boolean;
  dragging?: boolean;
  swiped?: boolean;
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
  const sections = [HOME, ...withMoney<Section>(list.visible, list.moneyAt, noMoney ? null : (MONEY_HOME as Section)), ...HELP] as Section[];
  const settings = path === '/settings' || path.startsWith('/settings/');
  const here = (href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));

  return (
    <div className={`drawer-scrim${closing ? ' closing' : ''}${dragging ? ' dragging' : ''}${swiped ? ' swiped' : ''}`} onClick={onClose}>
      <div ref={ref} className="drawer" role="dialog" aria-modal="true" aria-label="Все разделы" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <b className="display">Разделы</b>
          <button className="icon-btn drawer-close" type="button" aria-label="Закрыть" onClick={onClose}>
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
                <Link className="drawer-item" style={tint(s.href)} href={tabs ? tabs[0].href.split('?')[0] : s.href} aria-current={here(s.href) && act < 0 ? 'page' : undefined} data-here={here(s.href) || undefined}>
                  <span className="drawer-ico" aria-hidden="true">
                    <Icon name={s.icon} size={18} />
                  </span>
                  <span style={{ flex: 1 }}>{s.label}</span>
                  {n > 0 && (
                    <span className="badge" aria-label={`${n} на сегодня`}>
                      {n}
                    </span>
                  )}
                </Link>
                {tabs && (
                  <div className="drawer-tabs" style={tint(s.href)} role="group" aria-label={s.label}>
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
          <Link className="drawer-item" style={tint('/settings')} href="/settings" aria-current={settings ? 'page' : undefined} data-here={settings || undefined}>
            <span className="drawer-ico" aria-hidden="true">
              <Icon name="settings" size={18} />
            </span>
            <span style={{ flex: 1 }}>Настройки</span>
          </Link>
        </nav>
      </div>
    </div>
  );
}
