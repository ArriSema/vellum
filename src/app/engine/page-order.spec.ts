import { describe, expect, it } from 'vitest';
import { moveTogether } from './page-order';

describe('moving pages', () => {
  it('moves one page', () => {
    expect(moveTogether(5, 0, 2, new Set())).toEqual([1, 2, 0, 3, 4]);
    expect(moveTogether(5, 4, 0, new Set([1, 2]))).toEqual([4, 0, 1, 2, 3]);
  });

  it('moves every selected page to where one of them is dropped, in their order', () => {
    expect(moveTogether(6, 4, 1, new Set([4, 0]))).toEqual([0, 4, 1, 2, 3, 5]);
    expect(moveTogether(6, 0, 5, new Set([0, 2]))).toEqual([1, 3, 4, 5, 0, 2]);
    expect(moveTogether(3, 1, 0, new Set([0, 1, 2]))).toEqual([0, 1, 2]);
  });
});
