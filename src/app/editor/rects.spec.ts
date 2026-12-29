import { describe, expect, it } from 'vitest';
import { moved, resized } from './rects';

describe('moving and resizing what is staged', () => {
  it('keeps a moved box on the page, at its size', () => {
    expect(moved([10, 10, 30, 20], 5, -50, 100, 100)).toEqual([15, 0, 35, 10]);
    expect(moved([10, 10, 30, 20], 500, 500, 100, 100)).toEqual([80, 90, 100, 100]);
  });

  it('drags one corner and leaves the opposite one', () => {
    expect(resized([10, 10, 30, 20], 'se', 10, 5, false, 100, 100)).toEqual([10, 10, 40, 25]);
    expect(resized([10, 10, 30, 20], 'nw', -20, 100, false, 100, 100)).toEqual([0, 12, 30, 20]);
  });

  it('keeps the shape of a signature, at the edge of the page too', () => {
    expect(resized([10, 10, 30, 20], 'se', 20, 0, true, 100, 100)).toEqual([10, 10, 50, 30]);
    expect(resized([10, 80, 30, 90], 'se', 80, 0, true, 100, 100)).toEqual([10, 80, 50, 100]);
  });
});
