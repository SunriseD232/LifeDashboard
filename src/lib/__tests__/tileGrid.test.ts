import { describe, expect, it } from 'vitest';
import { gridCols, packTiles, rowsFor, type TileBox } from '../tileGrid';

const wide = (h: number, grow = true): TileBox => ({ w: 2, h, grow });
const small: TileBox = { w: 1, h: 1, grow: true };

describe('сетка плиток', () => {
  it('колонок чётное число, ряды — вверх до целого', () => {
    expect([600, 759, 760, 1499, 1500, 1940].map(gridCols)).toEqual([2, 2, 4, 4, 6, 6]);
    expect([0, 172, 173, 356, 357].map((h) => rowsFor(h))).toEqual([1, 1, 2, 2, 3]);
  });
  it('мелкие заполняют промежутки, хоть и стоят позже', () => {
    const p = packTiles([wide(3), wide(2), wide(2, false), small, small], 4);
    expect(p[0]).toEqual({ col: 0, row: 0, w: 2, h: 3 });
    expect(p[1]).toEqual({ col: 2, row: 0, w: 2, h: 2 });
    expect(p[2]).toMatchObject({ col: 2, row: 2 });
    expect(p[3]).toMatchObject({ col: 0, row: 3 });
    expect(p[4]).toMatchObject({ col: 1, row: 3 });
  });
  it('набор владельца ложится ровным прямоугольником, ничего не растянуто', () => {
    const set = [wide(3), wide(2), wide(2, false), small, wide(2, false), wide(2, false), small];
    for (const [cols, rows] of [[6, 4], [4, 6]]) {
      const p = packTiles(set, cols);
      expect(p.map((x) => [x.w, x.h])).toEqual(set.map((t) => [t.w, t.h]));
      expect(Math.max(...p.map((x) => x.row + x.h))).toBe(rows);
    }
  });
  it('маленькую перетащили наверх — она наверху', () => {
    const rest = [wide(3), wide(2), wide(2, false), wide(2, false), wide(2, false), small];
    for (const cols of [4, 6]) {
      expect(packTiles([small, ...rest], cols)[0]).toMatchObject({ col: 0, row: 0 });
      if (cols === 6) expect(packTiles([rest[0], small, ...rest.slice(1)], cols)[1]).toMatchObject({ col: 2, row: 0 });
    }
  });
  it('маленькая не сдвигает широкие с общих линий', () => {
    const p = packTiles([wide(3), wide(2), wide(2, false), small, wide(2, false), wide(2, false), small], 6);
    for (const x of p) if (x.w === 2) expect(x.col % 2).toBe(0);
  });
  it('дыру закрывает сосед, но не «Активность»', () => {
    expect(packTiles([wide(3), wide(2)], 4)[1].h).toBe(3);
    expect(packTiles([wide(3), wide(2, false)], 4)[1].h).toBe(2);
    expect(packTiles([wide(1), small], 4)[1].w).toBe(2);
  });
  it('плитки не налезают и не выходят за края', () => {
    let r = 5;
    const rnd = (n: number) => (r = (r * 16807) % 2147483647) % n;
    for (let k = 0; k < 200; k++) {
      const cols = [2, 4, 6][rnd(3)];
      const seen = new Set<string>();
      for (const p of packTiles(Array.from({ length: 1 + rnd(15) }, () => ({ w: 1 + rnd(2), h: 1 + rnd(3), grow: rnd(2) > 0 })), cols)) {
        expect(p.col + p.w).toBeLessThanOrEqual(cols);
        for (let y = p.row; y < p.row + p.h; y++)
          for (let x = p.col; x < p.col + p.w; x++) {
            expect(seen.has(`${y}:${x}`)).toBe(false);
            seen.add(`${y}:${x}`);
          }
      }
    }
  });
});
