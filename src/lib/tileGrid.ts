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
  return width >= 1500 ? 6 : width >= 760 ? 4 : 2;
}

/** Сколько рядов нужно содержимому высотой px. */
export function rowsFor(px: number, cell = CELL): number {
  return Math.max(1, Math.ceil((px + GAP) / (cell + GAP)));
}

/** Расставить плитки в порядке order: каждую — в первое свободное место сверху слева. */
function place(tiles: TileBox[], cols: number, order: number[]) {
  const used: boolean[][] = [];
  const free = (r: number, c: number, w: number, h: number) => {
    if (c + w > cols) return false;
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) if (used[y]?.[x]) return false;
    return true;
  };
  const take = (r: number, c: number, w: number, h: number) => {
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) (used[y] ??= [])[x] = true;
  };
  const find = (w: number, h: number): Place => {
    for (let row = 0; ; row++)
      for (let col = 0; col + w <= cols; col += w) if (free(row, col, w, h)) return { col, row, w, h };
  };
  const out: Place[] = [];
  for (const i of order) {
    const p = find(Math.min(tiles[i].w, cols), tiles[i].h);
    take(p.row, p.col, p.w, p.h);
    out[i] = p;
  }
  return { out, rows: used.length, free, take };
}

/**
 * Места плиток. Широкие начинаются только с чётной колонки, поэтому их края
 * всегда на общих линиях, а мелкие заполняют промежутки. Если по порядку
 * остаётся лишний ряд, сначала ставим широкие, потом мелкие, — но только когда
 * мелкие съедут не больше чем на ряд: куда человек перетащил, там и стоит. Что
 * всё равно
 * пусто, закрывают соседи: не больше чем на колонку вправо или на ряд вниз.
 */
export function packTiles(tiles: TileBox[], cols: number): Place[] {
  const all = tiles.map((_, i) => i);
  const byOrder = place(tiles, cols, all);
  const wideFirst = place(tiles, cols, [...all.filter((i) => tiles[i].w > 1), ...all.filter((i) => tiles[i].w === 1)]);
  const near = all.every((i) => wideFirst.out[i].row - byOrder.out[i].row <= 1);
  const { out, rows, free, take } = wideFirst.rows < byOrder.rows && near ? wideFirst : byOrder;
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
