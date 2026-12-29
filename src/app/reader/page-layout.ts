/** Where each page lies in the scrolling column, in screen pixels. */
export interface PageLayout {
  zoom: number;
  tops: number[];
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
  margin: number
): PageLayout {
  const widths = pages.map((p) => Math.round(p.width * zoom));
  const heights = pages.map((p) => Math.round(p.height * zoom));
  const tops: number[] = [];
  let y = TOP;
  for (const height of heights) {
    tops.push(y);
    y += height + PAGE_GAP;
  }
  const widest = widths.reduce((a, b) => Math.max(a, b), 0);
  return { zoom, tops, widths, heights, width: Math.max(viewportWidth, widest + 2 * margin), height: y - PAGE_GAP + BOTTOM };
}

/** The page at a height in the column; a gap belongs to the page above it. */
export function pageAt(layout: PageLayout, y: number): number {
  let low = 0;
  let high = layout.tops.length - 1;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (layout.tops[mid] <= y) low = mid;
    else high = mid - 1;
  }
  return low;
}
