import type * as MuPdfNamespace from 'mupdf';

/** What is at the end of a path, or null: MuPDF fails if asked for something inside what is not there. */
export function entry(from: MuPdfNamespace.PDFObject, ...path: string[]): MuPdfNamespace.PDFObject {
  let at = from;
  for (const key of path) {
    if (!at.isDictionary()) return at;
    at = at.get(key);
  }
  return at;
}

export function listOf(obj: MuPdfNamespace.PDFObject): MuPdfNamespace.PDFObject[] {
  return obj.isArray() ? Array.from({ length: obj.length }, (_, i) => obj.get(i)) : [];
}

export function setAnnots(doc: MuPdfNamespace.PDFDocument, page: MuPdfNamespace.PDFObject, annots: MuPdfNamespace.PDFObject[]): void {
  if (annots.length === 0) {
    page.delete('Annots');
    return;
  }
  const list = doc.newArray();
  annots.forEach((a) => list.push(a));
  page.put('Annots', list);
}
