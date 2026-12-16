'use client';

import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { usePlusOverride } from '@/lib/plus';
import { activeIndex, RANK, wasPop, type BarItem, type Context } from '@/lib/superapp';
import { Icon } from './icons';

/**
 * Нижнее меню супер-аппа на телефоне (макет «Итог · Б»): тёмная капсула,
 * круглая «+» цвета раздела посередине. У главной — четыре иконки без
 * подписей, у разделов — «‹ Главная» и вкладки раздела с подписями.
 * Сменился раздел — старое меню уезжает, новое приезжает с другой стороны.
 * Прошлое меню помним на уровне модуля: при переходе в «Деньги» меняется вся
 * оболочка, а уехать старому меню надо.
 */

interface Shown {
  ctx: Context;
  items: BarItem[];
}
let lastShown: Shown | null = null;

export default function PhoneBar({
  ctx,
  items,
  onPlus,
  badges,
  className,
}: {
  ctx: Context;
  items: BarItem[];
  /** Что делает «+», если раздел не поставил своё (usePlusAction). Нет — без «+». */
  onPlus?: () => void;
  badges?: Record<string, number>;
  className?: string;
}) {
  const path = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const [leaving, setLeaving] = useState<(Shown & { to: 'left' | 'right' }) | null>(null);
  const [enterFrom, setEnterFrom] = useState<'left' | 'right' | null>(null);
  const own = usePlusOverride();
  const plus = own ? { label: own.label, run: own.run } : onPlus ? { label: 'Записать', run: onPlus } : null;

  useEffect(() => {
    const prev = lastShown;
    lastShown = { ctx, items };
    // «Назад» жестом — меню просто сменилось, без второго проезда.
    if (!prev || prev.ctx === ctx || wasPop()) return;
    // Вглубь (дальше от главной) — старое уезжает влево, новое приезжает справа.
    const deeper = RANK[ctx] > RANK[prev.ctx];
    setLeaving({ ...prev, to: deeper ? 'left' : 'right' });
    setEnterFrom(deeper ? 'right' : 'left');
  }, [ctx]); // eslint-disable-line react-hooks/exhaustive-deps

  // Уехавшее меню убираем после анимации (отдельно: эффект выше в разработке
  // React запускает дважды, и таймер там отменился бы).
  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => {
      setLeaving(null);
      setEnterFrom(null);
    }, 450);
    return () => clearTimeout(t);
  }, [leaving]);

  const cols = (n: number) => `cols-${n + 1}`;
  return (
    <nav className={`sbar${ctx === 'hub' ? ' sbar-icons' : ''}${className ? ` ${className}` : ''}`} aria-label="Разделы">
      {leaving && (
        <div className={`sbar-row ${cols(leaving.items.length)} sbar-out-${leaving.to}`} aria-hidden="true">
          <Row ctx={leaving.ctx} items={leaving.items} path="" search="" />
        </div>
      )}
      <div className={`sbar-row ${cols(items.length)}${enterFrom ? ` sbar-in-${enterFrom}` : ''}`}>
        <Row ctx={ctx} items={items} path={path} search={search} badges={badges} plus={plus} />
      </div>
    </nav>
  );
}

function Row({
  ctx,
  items,
  path,
  search,
  plus,
  badges,
}: {
  ctx: Context;
  items: BarItem[];
  path: string;
  search: string;
  plus?: { label: string; run: () => void } | null;
  badges?: Record<string, number>;
}) {
  const active = path ? activeIndex(items, path, search) : -1;
  // «+» — посередине: после первой половины кнопок (у «Денег» — после трёх).
  const mid = Math.ceil(items.length / 2);
  const link = (it: BarItem, i: number) => {
    // В разделах первая — «‹ Главная»: она ведёт из раздела, остальные — внутри него.
    const home = ctx !== 'hub' && i === 0;
    return (
      <Link
        key={it.href + i}
        className={`sbar-btn${home ? ' sbar-home' : ''}`}
        href={it.href}
        aria-label={ctx === 'hub' ? (badges?.[it.href] ? `${it.label}, ${badges[it.href]} на сегодня` : it.label) : undefined}
        aria-current={i === active ? 'page' : undefined}
      >
        <Icon name={home ? 'back' : it.icon} size={ctx === 'hub' ? 22 : 20} strokeWidth={2.2} />
        {ctx !== 'hub' && <span className="sbar-label">{it.label}</span>}
        {!!badges?.[it.href] && (
          <span className="badge" aria-label={`${badges[it.href]} на сегодня`}>
            {badges[it.href]}
          </span>
        )}
      </Link>
    );
  };
  return (
    <>
      {items.slice(0, mid).map((it, i) => link(it, i))}
      <span className="sbar-gap">
        {plus && path && (
          <button className="sbar-plus" type="button" aria-label={plus.label} onClick={plus.run}>
            <Icon name="plus" size={24} strokeWidth={2.4} />
          </button>
        )}
      </span>
      {items.slice(mid).map((it, i) => link(it, i + mid))}
    </>
  );
}
