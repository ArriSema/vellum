import type * as MuPdfNamespace from 'mupdf';
import { PdfRect } from './pdf-models';
import { entry } from './pdf-objects';

type Page = MuPdfNamespace.PDFPage;

/** Further than anything is drawn, in points: content can lie off the page, and goes too. */
const FAR = 20000;

/** Whether part of a page is out of sight, past the edge it is shown to. */
export function isCropped(page: MuPdfNamespace.PDFObject): boolean {
  const sizeOf = (key: string) => {
    const box = page.getInheritable(key);
    if (!box.isArray() || box.length < 4) return null;
    const [x0, y0, x1, y1] = [0, 1, 2, 3].map((i) => box.get(i).asNumber());
    return [Math.abs(x1 - x0), Math.abs(y1 - y0)];
  };
  const [shown, whole] = [sizeOf('CropBox'), sizeOf('MediaBox')];
  return !!shown && !!whole && (shown[0] < whole[0] - 1 || shown[1] < whole[1] - 1);
}

/** The four strips round a box, each as long as it can be, so that whatever lies outside is in one of them whole. */
export const around = ([x0, y0, x1, y1]: PdfRect): PdfRect[] => [
  [-FAR, -FAR, x0, FAR],
  [x1, -FAR, FAR, FAR],
  [-FAR, -FAR, FAR, y0],
  [-FAR, y1, FAR, FAR]
];

/** Takes out the words, pixels and drawings outside a box. A drawing that crosses its edge stays, as half of one cannot go. */
export function stripOutside(P: typeof MuPdfNamespace.PDFPage, page: Page, keep: PdfRect): void {
  for (const rect of around(keep)) {
    const annot = page.createAnnotation('Redact');
    annot.setRect(rect);
    annot.update();
  }
  page.applyRedactions(false, P.REDACT_IMAGE_PIXELS, P.REDACT_LINE_ART_REMOVE_IF_COVERED, P.REDACT_TEXT_REMOVE);
}

/** The letters that lie wholly outside a box, those out of sight included. */
export function lettersOutside(page: Page, [x0, y0, x1, y1]: PdfRect): string {
  let found = '';
  page.toStructuredText('preserve-whitespace,clip=no').walk({
    onChar: (c, _origin, _font, _size, quad) => {
      const xs = [quad[0], quad[2], quad[4], quad[6]];
      const ys = [quad[1], quad[3], quad[5], quad[7]];
      const out = Math.max(...xs) < x0 || Math.min(...xs) > x1 || Math.max(...ys) < y0 || Math.min(...ys) > y1;
      if (out && c.trim()) found += c;
    }
  });
  return found;
}

/** Makes what is shown of a page all there is of it. */
export function settleEdge(page: MuPdfNamespace.PDFObject): void {
  page.put('MediaBox', page.get('CropBox'));
  for (const key of ['CropBox', 'BleedBox', 'TrimBox', 'ArtBox', 'Thumb', 'PieceInfo']) page.delete(key);
}

/** Shows a page to the full size it has in the file. */
export function showWhole(page: MuPdfNamespace.PDFObject): void {
  // Set, not taken away: a page can have it from the list of pages it is in.
  page.put('CropBox', page.getInheritable('MediaBox'));
}

export type OutlineEdit =
  | { kind: 'add'; title: string; pageIndex: number }
  | { kind: 'rename'; path: number[]; title: string }
  | { kind: 'delete'; path: number[] };

/** Adds, renames or deletes a bookmark. One goes with all that is under it. */
export function editOutline(doc: MuPdfNamespace.PDFDocument, edit: OutlineEdit): void {
  const at = doc.outlineIterator();
  if (edit.kind === 'add') {
    // Before the first one that leads further on, so that they stay in the order of the pages.
    const top = doc.loadOutline() ?? [];
    const before = top.findIndex((item) => item.page !== undefined && item.page > edit.pageIndex);
    for (let i = before < 0 ? top.length : before; i > 0; i--) at.next();
    const uri = doc.formatLinkURI({ type: 'XYZ', chapter: 0, page: edit.pageIndex, x: 0, y: 0, zoom: 0, width: 0, height: 0 });
    at.insert({ title: edit.title, uri, open: false });
    return;
  }
  edit.path.forEach((index, depth) => {
    if (depth > 0) at.down();
    for (let i = 0; i < index; i++) at.next();
  });
  const item = at.item();
  if (!item) throw new Error('That bookmark is no longer there.');
  if (edit.kind === 'rename') at.update({ title: edit.title, uri: item.uri, open: item.open });
  else at.delete();
  const root = entry(doc.getTrailer(), 'Root');
  if (!doc.loadOutline()?.length) root.delete('Outlines');
}
