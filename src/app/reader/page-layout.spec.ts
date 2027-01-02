import { describe, expect, it } from 'vitest';
import { PAGE_GAP, firstOfRow, layOutPages, openingZoom, pageAt, rowOf, rowSizes } from './page-layout';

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

describe('two pages side by side', () => {
  const five = [...pages, ...pages.slice(0, 2)];

  it('pairs them from the first, or after a cover', () => {
    expect([0, 1, 2, 3, 4].map((p) => rowOf(p, 'pairs'))).toEqual([0, 0, 1, 1, 2]);
    expect([0, 1, 2, 3, 4].map((p) => rowOf(p, 'book'))).toEqual([0, 1, 1, 2, 2]);
    for (const view of ['column', 'pairs', 'book'] as const) {
      for (let p = 0; p < 9; p++) expect(rowOf(firstOfRow(rowOf(p, view), view), view)).toBe(rowOf(p, view));
    }
  });

  it('lays a pair level, apart, and inside the margins, and the next below the taller', () => {
    for (const view of ['pairs', 'book'] as const) {
      const l = layOutPages(five, 1, 1000, 24, view);
      five.forEach((_, i) => {
        expect(l.lefts[i]).toBeGreaterThanOrEqual(24);
        expect(l.lefts[i] + l.widths[i]).toBeLessThanOrEqual(l.width - 24);
        if (i === 0) return;
        if (rowOf(i, view) === rowOf(i - 1, view)) {
          expect(l.tops[i]).toBe(l.tops[i - 1]);
          expect(l.lefts[i]).toBe(l.lefts[i - 1] + l.widths[i - 1] + PAGE_GAP);
        } else expect(l.tops[i]).toBeGreaterThanOrEqual(l.tops[i - 1] + l.heights[i - 1] + PAGE_GAP);
      });
    }
    const l = layOutPages(five, 1, 1000, 24, 'pairs');
    expect([pageAt(l, l.tops[1]), pageAt(l, l.tops[3] + 10), pageAt(l, 1e6)]).toEqual([0, 2, 4]);
  });

  it('says how wide a row is, and what of it is the gap', () => {
    expect(rowSizes(five, 'book')).toEqual([
      { width: 600, height: 800, gap: 0 },
      { width: 1400, height: 800, gap: PAGE_GAP },
      { width: 1400, height: 800, gap: PAGE_GAP }
    ]);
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
