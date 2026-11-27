'use client';

import { useEffect } from 'react';

/**
 * Экранная клавиатура на телефоне: её высоту кладём в --kb, видимую часть
 * экрана — в --vvh и --vvt (высота и сдвиг сверху), а при открытой клавиатуре
 * ставим класс kb-open на <html>. Нижние панели по CSS встают над ней, окна
 * снизу (.sheet) ужимаются до видимой части — поле, в котором пишешь, не
 * уходит под клавиатуру (на iPhone страница под ней не сжимается).
 */
export function useKeyboardOffset(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    let open = false;
    const update = () => {
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      root.style.setProperty('--kb', `${kb}px`);
      root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      root.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`);
      const now = kb > 80;
      root.classList.toggle('kb-open', now);
      // Клавиатура только что выехала — показать поле, в котором курсор, внутри окна.
      if (now && !open) {
        requestAnimationFrame(() => {
          const el = document.activeElement as HTMLElement | null;
          if (el && el !== document.body && el.closest('.sheet, .dialog')) el.scrollIntoView({ block: 'nearest' });
        });
      }
      open = now;
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      root.style.removeProperty('--kb');
      root.style.removeProperty('--vvh');
      root.style.removeProperty('--vvt');
      root.classList.remove('kb-open');
    };
  }, []);
}
