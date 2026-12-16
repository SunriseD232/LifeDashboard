'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { activeIndex, type BarItem } from '@/lib/superapp';

/**
 * Телефон: вкладки раздела в его цветной шапке («Дома / Купить / Готовить»).
 * Переход — replace: «Назад» уводит из раздела, а не листает вкладки.
 */
export default function SectionTabs({ items, label }: { items: BarItem[]; label: string }) {
  const path = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const router = useRouter();
  const active = activeIndex(items, path, search);
  return (
    <div className="head-tabs" role="group" aria-label={label}>
      {items.map((t, i) => (
        <button key={t.href} type="button" aria-pressed={i === active} onClick={() => i !== active && router.replace(t.href, { scroll: false })}>
          {t.label}
        </button>
      ))}
    </div>
  );
}
