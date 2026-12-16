import { describe, expect, it } from 'vitest';
import { mergeOrder, moveId } from '../tileDrag';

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
