import type { PdfRect } from './pdf-models';

/** Where a rectangle on a page lands once the page is turned a quarter; width and height are the page's before. */
export function rotateRect([x0, y0, x1, y1]: PdfRect, delta: 90 | -90, width: number, height: number): PdfRect {
  return delta === 90 ? [height - y1, x0, height - y0, x1] : [y0, width - x1, y1, width - x0];
}
