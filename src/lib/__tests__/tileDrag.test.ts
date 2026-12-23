import { describe, expect, it } from 'vitest';
import { mergeOrder, moveId, spotAt } from '../tileDrag';

describe('перестановка плиток', () => {
  it('переносит плитку на место другой', () => {
    expect(moveId(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(moveId(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    const same = ['a', 'b'];
    expect(moveId(same, 'a', 'a')).toBe(same);
  });
  it('скрытые плитки остаются на своих местах', () => {
    // x и y скрыты; видимые a b c переставили в c a b.
    expect(mergeOrder(['a', 'x', 'b', 'y', 'c'], ['c', 'a', 'b'])).toEqual(['c', 'x', 'a', 'y', 'b']);
  });
});

describe('место под указателем', () => {
  const spots = [
    { id: 'a', x: 0, y: 0, w: 100, h: 100 },
    { id: 'b', x: 112, y: 0, w: 100, h: 100 },
  ];
  it('плитка по точке; край и промежуток — никакая', () => {
    expect(spotAt(spots, 50, 50)).toBe('a');
    expect(spotAt(spots, 160, 90)).toBe('b');
    expect([spotAt(spots, 98, 50), spotAt(spots, 106, 50), spotAt(spots, 50, 300)]).toEqual([null, null, null]);
  });
});
