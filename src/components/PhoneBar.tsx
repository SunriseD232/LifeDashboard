'use client';

import { usePlusOverride } from '@/lib/plus';
import { haptic } from '@/lib/motion';
import { Icon } from './icons';
import { markSheetOrigin } from './Phone';

/**
 * Телефон: внизу посередине — одна круглая «+», общая для всего приложения.
 * Разделы — в меню «☰» слева сверху (NavMenu). Раздел может дать «+» своё
 * действие (usePlusAction), иначе «+» делает onPlus — «Записать или спросить».
 */
export default function PhoneBar({ onPlus }: { onPlus: () => void }) {
  const own = usePlusOverride();
  const plus = own ?? { label: 'Записать или спросить', run: onPlus };
  return (
    <div className="sbar">
      <button className="sbar-plus" type="button" aria-label={plus.label} onClick={(e) => {
          haptic();
          // Окно, которое сейчас откроется, вырастет из этой кнопки.
          markSheetOrigin(e.currentTarget);
          plus.run();
        }}>
        <Icon name="plus" size={26} strokeWidth={2.4} />
      </button>
    </div>
  );
}
