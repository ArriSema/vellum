import { describe, expect, it } from 'vitest';
import { PAGE_GAP, layOutPages, openingZoom, pageAt } from './page-layout';

const pages = [
  { width: 600, height: 800 },
  { width: 800, height: 600 },
  { width: 600, height: 800 }
];

describe('page layout', () => {
  it('stacks the pages with a gap between them', () => {
    const l = layOutPages(pages, 0.5, 1000, 24);
    expect(l.tops[1] - l.tops[0]).toBe(400 + PAGE_GAP);
    expect(l.tops[2] - l.tops[1]).toBe(300 + PAGE_GAP);
    expect(l.height).toBeGreaterThan(l.tops[2] + 400);
  });

  it('is as wide as the window, or as the widest page needs', () => {
    expect(layOutPages(pages, 0.5, 1000, 24).width).toBe(1000);
    expect(layOutPages(pages, 2, 1000, 24).width).toBe(1648);
  });

  it('finds the page at a height, from before the first to after the last', () => {
    const l = layOutPages(pages, 1, 1000, 24);
    expect(pageAt(l, -50)).toBe(0);
    for (let i = 0; i < 3; i++) {
      expect(pageAt(l, l.tops[i])).toBe(i);
      expect(pageAt(l, l.tops[i] + l.heights[i] + PAGE_GAP - 1)).toBe(i);
    }
    expect(pageAt(l, 1e6)).toBe(2);
  });
});

describe('openingZoom', () => {
  const [tall, wide, poster] = [{ width: 595 }, { width: 842 }, { width: 3000 }];
  it('fits landscape pages among upright ones, unless everything would be too small to read', () => {
    expect(openingZoom(tall, [tall, tall], 2000)).toBe(1.2);
    expect(openingZoom(tall, [tall, wide], 842)).toBe(1);
    expect(openingZoom(tall, [tall, poster], 842)).toBe(1.2);
    // On a phone, the page being read comes first.
    expect(openingZoom(tall, [tall, wide], 357)).toBeCloseTo(0.6, 2);
  });
});
