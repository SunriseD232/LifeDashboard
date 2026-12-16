'use client';

import { useEffect, useState } from 'react';
import { BG_COOKIE, BGS, isBg, isPalette, isSize, PALETTE_COOKIE, PALETTES, saveCookie, SWATCHES, SIZE_COOKIE, SIZES, syncThemeColor, THEMES as ORDER, THEME_COOKIE, type Bg, type Palette, type Size, type Theme } from '@/lib/theme';
import { Icon } from './icons';
import { rovingKeys } from './roving';

const LABEL: Record<Theme, string> = { system: 'как в системе', light: 'светлая', dark: 'тёмная' };
const ICON: Record<Theme, string> = { system: 'monitor', light: 'sun', dark: 'moon' };

/**
 * Переключатель темы: как в системе → светлая → тёмная. Выбор — на этом
 * устройстве (кука ld_theme): на телефоне можно держать тёмную, на работе
 * светлую. Скрипт в src/app/layout.tsx до отрисовки ставит
 * <html data-theme>, поэтому страница не мигает светлой при загрузке.
 */
export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>('system');

  useEffect(() => {
    const t = document.documentElement.dataset.theme as Theme | undefined;
    if (t && ORDER.includes(t)) setTheme(t);
  }, []);

  const next = () => {
    const t = ORDER[(ORDER.indexOf(theme) + 1) % ORDER.length];
    setTheme(t);
    document.documentElement.dataset.theme = t;
    saveCookie(THEME_COOKIE, t);
    syncThemeColor();
  };

  const label = `Тема: ${LABEL[theme]}. Сменить`;
  return (
    <button className="icon-btn bare" type="button" onClick={next} aria-label={label} title={label}>
      <Icon name={ICON[theme]} />
    </button>
  );
}

/** Тема тремя кнопками — в Настройках (на телефоне переключателя в панели нет). */
export function ThemePicker() {
  const [theme, setTheme] = useState<Theme>('system');
  useEffect(() => {
    const t = document.documentElement.dataset.theme as Theme | undefined;
    if (t && ORDER.includes(t)) setTheme(t);
  }, []);
  const pick = (t: Theme) => {
    setTheme(t);
    document.documentElement.dataset.theme = t;
    saveCookie(THEME_COOKIE, t);
    syncThemeColor();
  };
  return (
    <div className="theme-picker" role="radiogroup" onKeyDown={rovingKeys} aria-label="Тема" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {ORDER.map((t) => (
        <button key={t} type="button" className="chip" role="radio" aria-checked={theme === t} tabIndex={theme === t ? 0 : -1} onClick={() => pick(t)}>
          <Icon name={ICON[t]} size={16} />
          {LABEL[t].charAt(0).toUpperCase() + LABEL[t].slice(1)}
        </button>
      ))}
    </div>
  );
}

/**
 * Оформление в Настройках: тема, цветовая гамма разделов, фон и размер
 * текста. Всё — на этом устройстве (куки), применяется сразу.
 */
export function AppearancePicker() {
  const [palette, setPalette] = useState<Palette>('bright');
  const [size, setSize] = useState<Size>('md');
  const [bg, setBg] = useState<Bg>('cool');
  useEffect(() => {
    const { palette: p, size: s, bg: b } = document.documentElement.dataset;
    setPalette(isPalette(p) ? p : 'bright');
    setSize(isSize(s) ? s : 'md');
    setBg(isBg(b) ? b : 'cool');
  }, []);
  const pickBg = (b: Bg) => {
    setBg(b);
    if (b === 'cool') delete document.documentElement.dataset.bg;
    else document.documentElement.dataset.bg = b;
    saveCookie(BG_COOKIE, b);
    syncThemeColor();
  };
  const pickPalette = (p: Palette) => {
    setPalette(p);
    if (p === 'bright') delete document.documentElement.dataset.palette;
    else document.documentElement.dataset.palette = p;
    saveCookie(PALETTE_COOKIE, p);
    syncThemeColor();
  };
  const pickSize = (s: Size) => {
    setSize(s);
    if (s === 'md') delete document.documentElement.dataset.size;
    else document.documentElement.dataset.size = s;
    saveCookie(SIZE_COOKIE, s);
  };
  return (
    <div className="appearance-picker" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="fld">
        <span className="label">Тема</span>
        <ThemePicker />
      </div>
      <div className="fld">
        <span className="label" id="palette-label">
          Цвета разделов
        </span>
        <div className="palettes" role="radiogroup" onKeyDown={rovingKeys} aria-labelledby="palette-label">
          {PALETTES.map((p) => (
            <button key={p.id} type="button" className="palette" role="radio" aria-checked={palette === p.id} tabIndex={palette === p.id ? 0 : -1} onClick={() => pickPalette(p.id)}>
              <span className="palette-t">
                <b>{p.label}</b>
                <small>{p.hint}</small>
              </span>
              <span className="palette-dots" data-palette={p.id} aria-hidden="true">
                {SWATCHES.map((sec) => (
                  <i key={sec} style={{ background: `var(--sec-${sec})` }} />
                ))}
              </span>
              {palette === p.id && <Icon name="check" size={18} strokeWidth={2.4} />}
            </button>
          ))}
        </div>
        <small className="muted" style={{ fontSize: 'calc(12px * var(--fs))' }}>
          У каждого раздела свой цвет — гамма меняет все сразу.
        </small>
      </div>
      <div className="fld">
        <span className="label" id="bg-label">
          Фон
        </span>
        <div className="swatches" role="radiogroup" onKeyDown={rovingKeys} aria-labelledby="bg-label">
          {BGS.map((b) => (
            <button
              key={b.id}
              type="button"
              className="swatch swatch-bg"
              role="radio"
              aria-checked={bg === b.id} tabIndex={bg === b.id ? 0 : -1}
              aria-label={b.label}
              title={b.label}
              style={{ '--bg-l1': b.light[0], '--bg-l2': b.light[1], '--bg-d1': b.dark[0], '--bg-d2': b.dark[1] } as React.CSSProperties}
              onClick={() => pickBg(b.id)}
            >
              {bg === b.id && <Icon name="check" size={18} strokeWidth={2.4} />}
            </button>
          ))}
        </div>
      </div>
      <div className="fld">
        <span className="label" id="size-label">
          Размер текста
        </span>
        <div className="seg seg-4" role="radiogroup" onKeyDown={rovingKeys} aria-labelledby="size-label">
          {SIZES.map((s) => (
            <button key={s.id} type="button" role="radio" aria-checked={size === s.id} tabIndex={size === s.id ? 0 : -1} onClick={() => pickSize(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="appearance-preview" aria-hidden="true">
        <span className="check round done" style={{ padding: 0, minHeight: 0 }}>
          <input type="checkbox" checked readOnly tabIndex={-1} />
          <span className="check-text">Так выглядит отмеченная задача</span>
        </span>
        <button className="btn btn-primary" type="button" tabIndex={-1}>
          Кнопка
        </button>
      </div>
    </div>
  );
}
