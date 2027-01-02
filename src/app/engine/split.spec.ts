import { describe, expect, it } from 'vitest';
import { atBookmarks, byRanges, everyFew } from './split';

const brief = (parts: ReturnType<typeof byRanges>) => (typeof parts === 'string' ? parts : parts.map((p) => `${p.name}: ${p.pages.join(' ')}`));
const mark = (title: string, page: number | null) => ({ title, target: page === null ? null : { pageIndex: page, y: 0 }, children: [] });

describe('splitting', () => {
  it('makes a file of every few pages, the last with what is left', () => {
    expect(brief(everyFew(2, 5))).toEqual(['pages 1-2: 0 1', 'pages 3-4: 2 3', 'page 5: 4']);
    expect(everyFew(0, 3)).toHaveLength(3);
    expect(everyFew(9, 3)).toHaveLength(1);
  });
  it('reads ranges, and says what is wrong with them', () => {
    expect(brief(byRanges('1-2, 4 ; 3-', 5))).toEqual(['pages 1-2: 0 1', 'page 4: 3', 'pages 3-5: 2 3 4']);
    expect(brief(byRanges('-2', 5))).toEqual(['pages 1-2: 0 1']);
    expect(byRanges('1-9', 5)).toMatch(/only 5/);
    expect(byRanges('4-2', 5)).toMatch(/backwards/);
    expect(byRanges('two', 5)).toMatch(/not a page/);
    expect(byRanges('0', 5)).toMatch(/only 5/);
    expect(byRanges('-', 5)).toMatch(/not a page/);
    expect(byRanges(' , ', 5)).toEqual([]);
  });
  it('goes by the top bookmarks, whatever order and letters they have', () => {
    const outline = [mark('Two: a/b?', 3), mark('One', 1), mark('Also one', 1), mark('Nowhere', null)];
    expect(brief(atBookmarks(outline, 5))).toEqual(['Start: 0', 'One: 1 2', 'Two a b: 3 4']);
    expect(atBookmarks([mark('Nowhere', null)], 5)).toEqual([]);
  });
});
