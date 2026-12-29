import { describe, expect, it } from 'vitest';
import { takeOutPaper } from './ink';

describe('taking the paper out of a photographed signature', () => {
  it('clears the paper, unevenly lit or dim, and keeps the ink', () => {
    for (const paper of [250, 150]) {
      const px = new Uint8ClampedArray(100 * 4);
      for (let i = 0; i < 100; i++) px.set([paper - (i % 10), paper - (i % 10), paper - (i % 10), 255], i * 4);
      px.set([20, 20, 60, 255], 0);
      takeOutPaper(px);
      expect(px[3]).toBe(255);
      for (let i = 1; i < 100; i++) expect(px[i * 4 + 3]).toBe(0);
    }
  });
});
