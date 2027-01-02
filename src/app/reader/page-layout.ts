/** One page under another, two side by side, or two side by side after a cover of its own, as in a book. */
export type PageArrangement = 'column' | 'pairs' | 'book';

/** Which row a page is in. */
export function rowOf(page: number, view: PageArrangement): number {
  return view === 'column' ? page : view === 'pairs' ? Math.floor(page / 2) : Math.floor((page + 1) / 2);
}

export function firstOfRow(row: number, view: PageArrangement): number {
  return view === 'column' ? row : view === 'pairs' ? row * 2 : Math.max(0, row * 2 - 1);
}

/** The pages as rows, for fitting to the window: how wide and high each is, and what of its width is the gap. */
export function rowSizes(pages: readonly { width: number; height: number }[], view: PageArrangement): { width: number; height: number; gap: number }[] {
  const rows: { width: number; height: number; gap: number }[] = [];
  pages.forEach((p, i) => {
    const row = (rows[rowOf(i, view)] ??= { width: 0, height: 0, gap: -PAGE_GAP });
    row.width += p.width;
    row.height = Math.max(row.height, p.height);
    row.gap += PAGE_GAP;
  });
  return rows;
}

/** Where each page lies in the scrolling column, in screen pixels. */
export interface PageLayout {
  zoom: number;
  tops: number[];
  lefts: number[];
  widths: number[];
  heights: number[];
  width: number;
  height: number;
}

export const PAGE_GAP = 16;
const TOP = 20;
/** Room for the pager, which floats over the foot of the last page. */
const BOTTOM = 72;

export function layOutPages(
  pages: readonly { width: number; height: number }[],
  zoom: number,
  viewportWidth: number,
  margin: number,
  view: PageArrangement = 'column'
): PageLayout {
  const widths = pages.map((p) => Math.round(p.width * zoom));
  const heights = pages.map((p) => Math.round(p.height * zoom));
  const tops: number[] = [];
  const lefts: number[] = [];
  const rows: number[][] = [];
  pages.forEach((_, i) => (rows[rowOf(i, view)] ??= []).push(i));
  const across = (row: number[]) => row.reduce((sum, i) => sum + widths[i], (row.length - 1) * PAGE_GAP);
  const width = Math.max(viewportWidth, rows.reduce((widest, row) => Math.max(widest, across(row)), 0) + 2 * margin);
  let y = TOP;
  for (const row of rows) {
    let x = (width - across(row)) / 2;
    // A last page with nothing beside it stays on its own side.
    if (view !== 'column' && row.length === 1 && row[0] > 0) x = width / 2 - PAGE_GAP / 2 - widths[row[0]];
    for (const i of row) {
      tops.push(y);
      lefts.push(Math.max(margin, x));
      x += widths[i] + PAGE_GAP;
    }
    y += Math.max(...row.map((i) => heights[i])) + PAGE_GAP;
  }
  return { zoom, tops, lefts, widths, heights, width, height: y - PAGE_GAP + BOTTOM };
}

/** Below this, words on an ordinary page are hard to read. */
const READABLE = 0.6;

/**
 * The zoom a document opens at: no larger than usual, with the page open fitting across the room there is. Wider pages
 * among the others, such as landscape ones, are fitted too unless that would make everything hard to read.
 */
export function openingZoom(page: { width: number }, pages: readonly { width: number }[], room: number): number {
  const own = Math.min(1.2, room / page.width);
  const all = room / pages.reduce((widest, p) => Math.max(widest, p.width), page.width);
  return all >= READABLE ? Math.min(own, all) : own;
}

/** The page at a height; a gap belongs to the page above it, and of two side by side it is the first. */
export function pageAt(layout: PageLayout, y: number): number {
  let low = 0;
  let high = layout.tops.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (layout.tops[mid] <= y) low = mid;
    else high = mid - 1;
  }
  while (low > 0 && layout.tops[low - 1] === layout.tops[low]) low--;
  return low;
}
