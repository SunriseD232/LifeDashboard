'use client';

import { useEffect, useState } from 'react';
import { calm } from '@/lib/motion';

/** Первые секунды после запуска: цифры «накатываются» с нуля. Потом — только при смене. */
const BOOT = typeof performance !== 'undefined' ? performance.now() : 0;
const fresh = () => typeof performance !== 'undefined' && performance.now() - BOOT < 4000 && !calm();

/**
 * Число как на табло: каждая цифра — барабан, при смене значения он
 * прокручивается к новой цифре (пружиной, младшие разряды чуть раньше).
 * Остальные знаки («₽», «/», пробелы, слова) — как есть. Диктор читает
 * обычный текст (sr-only), барабаны от него скрыты.
 */
export default function Ticker({ value, className }: { value: string | number; className?: string }) {
  const text = String(value);
  const [shown, setShown] = useState(() => (fresh() ? text.replace(/\d/g, '0') : text));
  useEffect(() => {
    if (shown === text) return;
    // Кадр в старом значении, затем новое — чтобы переход сработал.
    const id = requestAnimationFrame(() => setShown(text));
    return () => cancelAnimationFrame(id);
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const chars = [...shown];
  return (
    <span className={`ticker${className ? ` ${className}` : ''}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true" className="tk">
        {chars.map((c, i) => {
          const fromRight = chars.length - i;
          if (!/\d/.test(c))
            return (
              <span key={`c${fromRight}`} className="tk-c">
                {c}
              </span>
            );
          const d = Number(c);
          return (
            <span key={`d${fromRight}`} className="tk-d">
              <span className="tk-r" style={{ transform: `translateY(${-d * 10}%)`, transitionDelay: `${Math.min(fromRight, 6) * 25}ms` }}>
                {DIGITS}
              </span>
              {/* Невидимая цифра задаёт ширину и базовую линию. */}
              <span className="tk-w">{c}</span>
            </span>
          );
        })}
      </span>
    </span>
  );
}

const DIGITS = '0123456789'.split('').map((d) => <i key={d}>{d}</i>);
