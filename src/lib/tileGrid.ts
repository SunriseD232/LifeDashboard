/**
 * Сетка плиток Главной на компьютере: клетки одного размера, плитка занимает
 * целое число клеток. Без экрана — только расчёт мест.
 */

/** Высота клетки, px: «Активность» (350) — ровно две клетки с промежутком. */
export const CELL = 172;
export const GAP = 12;

export interface TileBox {
  /** Ширина в колонках. */
  w: number;
  /** Высота в рядах. */
  h: number;
  /** Можно растянуть, чтобы закрыть дыру рядом. */
  grow?: boolean;
}

export interface Place {
  col: number;
  row: number;
  w: number;
  h: number;
}

/** Колонок всегда чётное число: широкие плитки (две колонки) встают парами. */
export function gridCols(width: number): number {
  return width >= 1500 ? 6 : width >= 900 ? 4 : 2;
}

/** Сколько рядов нужно содержимому высотой px. */
export function rowsFor(px: number, cell = CELL): number {
  return Math.max(1, Math.ceil((px + GAP) / (cell + GAP)));
}

/**
 * Места плиток по порядку: каждая — в первое свободное место сверху слева,
 * так мелкие заполняют промежутки. Широкие начинаются только с чётной колонки,
 * поэтому их края всегда на общих линиях. Что осталось пустым — закрывают соседи:
 * не больше чем на ряд вниз или одну колонку вправо.
 */
export function packTiles(tiles: TileBox[], cols: number): Place[] {
  const used: boolean[][] = [];
  const free = (r: number, c: number, w: number, h: number) => {
    if (c + w > cols) return false;
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (used[y]?.[x]) return false;
    return true;
  };
  const take = (r: number, c: number, w: number, h: number) => {
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) (used[y] ??= [])[x] = true;
  };
  const out = tiles.map((t): Place => {
    const w = Math.min(t.w, cols);
    for (let row = 0; ; row++)
      for (let col = 0; col + w <= cols; col += w)
        if (free(row, col, w, t.h)) {
          take(row, col, w, t.h);
          return { col, row, w, h: t.h };
        }
  });
  const rows = used.length;
  out.forEach((p, i) => {
    if (!tiles[i].grow) return;
    if (p.w === 1 && p.col % 2 === 0 && free(p.row, p.col + 1, 1, p.h)) {
      take(p.row, p.col + 1, 1, p.h);
      p.w = 2;
    }
    if (p.row + p.h < rows && free(p.row + p.h, p.col, p.w, 1)) {
      take(p.row + p.h, p.col, p.w, 1);
      p.h += 1;
    }
  });
  return out;
}
