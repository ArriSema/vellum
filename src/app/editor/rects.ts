import { PdfRect } from '../engine/pdf-models';

const SMALLEST = 8;

/** A box moved, and kept on the page. */
export function moved([x0, y0, x1, y1]: PdfRect, dx: number, dy: number, pageWidth: number, pageHeight: number): PdfRect {
  const x = Math.max(-x0, Math.min(pageWidth - x1, dx));
  const y = Math.max(-y0, Math.min(pageHeight - y1, dy));
  return [x0 + x, y0 + y, x1 + x, y1 + y];
}

/** A box with one corner dragged, the opposite one staying put. It can keep its shape. */
export function resized(
  [x0, y0, x1, y1]: PdfRect,
  corner: 'nw' | 'ne' | 'sw' | 'se',
  dx: number,
  dy: number,
  keepShape: boolean,
  pageWidth: number,
  pageHeight: number
): PdfRect {
  const west = corner.endsWith('w');
  const north = corner.startsWith('n');
  const room: [number, number] = [west ? x1 : pageWidth - x0, north ? y1 : pageHeight - y0];
  let width = Math.max(SMALLEST, Math.min(room[0], x1 - x0 + (west ? -dx : dx)));
  let height = Math.max(SMALLEST, Math.min(room[1], y1 - y0 + (north ? -dy : dy)));
  if (keepShape) {
    const ratio = (x1 - x0) / (y1 - y0);
    // Follows whichever way the pointer has gone further, as far as the page allows.
    width = Math.min(Math.max(width, height * ratio), room[0], room[1] * ratio);
    height = width / ratio;
  }
  return [west ? x1 - width : x0, north ? y1 - height : y0, west ? x1 : x0 + width, north ? y1 : y0 + height];
}
