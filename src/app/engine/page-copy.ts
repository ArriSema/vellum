import type * as MuPdfNamespace from 'mupdf';
import { entry, listOf, setAnnots } from './pdf-objects';

type Doc = MuPdfNamespace.PDFDocument;
type Obj = MuPdfNamespace.PDFObject;

const kindOf = (annot: Obj): string => {
  const kind = annot.get('Subtype');
  return kind.isName() ? kind.asName() : '';
};
const annotsOn = (doc: Doc, page: number): Obj[] => listOf(doc.findPage(page).get('Annots')).filter((a) => a.isDictionary());
const same = (a: Obj, b: Obj): boolean => a.isIndirect() && b.isIndirect() && a.asIndirect() === b.asIndirect();
const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/**
 * Takes the form fields on some pages out of the form, with what was filled into them. A field that is also on another
 * page stays there. For pages that are about to go: the boxes themselves are left on them, empty.
 */
export function leaveForm(doc: Doc, pages: number[]): void {
  const going = new Set(pages);
  // A page can be listed twice, and is then still there.
  const staying = new Set(range(doc.countPages()).filter((p) => !going.has(p)).map((p) => doc.findPage(p).asIndirect()));
  for (const page of going) {
    if (staying.has(doc.findPage(page).asIndirect())) continue;
    annotsOn(doc, page).filter((a) => kindOf(a) === 'Widget').forEach((widget) => leaveFormAlone(doc, widget));
  }
}

/** Takes one box out of the form and empties it, with the field it belongs to if that has no other. */
export function leaveFormAlone(doc: Doc, widget: Obj): void {
  const form = entry(doc.getTrailer(), 'Root', 'AcroForm');
  const without = (list: Obj, gone: Obj) => {
    const kept = doc.newArray();
    listOf(list).filter((x) => !same(x, gone)).forEach((x) => kept.push(x));
    return kept;
  };
  if (form.isDictionary()) form.delete('XFA');
  let field = widget;
  for (let depth = 0; depth < 32 && field.isDictionary(); depth++) {
    const parent = field.get('Parent');
    for (const key of ['V', 'DV', 'RV', 'TU', 'Opt', 'AP', 'MK', 'AA', 'A']) field.delete(key);
    if (form.isDictionary() && form.get('CO').isArray()) form.put('CO', without(form.get('CO'), field));
    if (!parent.isDictionary()) {
      if (form.isDictionary()) form.put('Fields', without(form.get('Fields'), field));
      return;
    }
    const others = without(parent.get('Kids'), field);
    parent.put('Kids', others);
    if (others.length > 0) return;
    field = parent;
  }
}

/**
 * Copies pages from one PDF into another with what is on them: comments, mark-up, links, and form fields that can still
 * be filled in. MuPDF's own copy takes only what is drawn in the page. Nothing comes from pages that are not asked for.
 * The source is spoilt by this, so it must be a reading of the file that nothing else uses.
 */
export function copyPages(target: Doc, source: Doc, pages: number[], at = target.countPages()): void {
  const all = range(source.countPages());
  leaveForm(source, all.filter((p) => !pages.includes(p)));

  // Links within the document are made again, to where their pages now are. Those to pages left behind go.
  const links = pages.map((p) =>
    (source.loadPage(p) as MuPdfNamespace.PDFPage).getLinks().flatMap((link) => {
      if (link.isExternal()) return [];
      try {
        const dest = source.resolveLinkDestination(link);
        const to = pages.indexOf(dest.page);
        return to < 0 ? [] : [{ bounds: link.getBounds(), dest: { ...dest, chapter: 0, page: at + to } }];
      } catch {
        return [];
      }
    })
  );
  const annots = pages.map((p) => annotsOn(source, p).filter((a) => kindOf(a) !== 'Link' || entry(a, 'A', 'URI').isString()));

  const map = target.newGraftMap();
  pages.forEach((p, k) => map.graftPage(at + k, source, p));

  // Much can point back at a page, and would bring all of it along: from here on there is nothing in them to bring.
  for (const annot of annots.flat()) for (const key of ['P', 'StructParent']) annot.delete(key);
  for (const page of all.map((p) => source.findPage(p))) {
    const keys: (string | number)[] = [];
    page.forEach((_, key) => keys.push(key));
    keys.forEach((key) => page.delete(key));
  }

  annots.forEach((list, k) => {
    const page = target.findPage(at + k);
    const copies = list.map((annot) => {
      const copy = map.graftObject(annot);
      const ref = copy.isIndirect() ? copy : target.addObject(copy);
      ref.put('P', page);
      return ref;
    });
    setAnnots(target, page, copies);
  });
  joinForm(target, source, map, annots.flat().filter((a) => kindOf(a) === 'Widget'));
  links.forEach((list, k) => {
    const page = target.loadPage(at + k) as MuPdfNamespace.PDFPage;
    for (const { bounds, dest } of list) page.createLink(bounds, target.formatLinkURI(dest));
  });
}

/** Makes copied boxes part of the form. Two fields of one name would be one field, so the newcomer is given another. */
function joinForm(target: Doc, source: Doc, map: MuPdfNamespace.PDFGraftMap, widgets: Obj[]): void {
  const from = entry(source.getTrailer(), 'Root', 'AcroForm');
  if (widgets.length === 0 || !from.isDictionary()) return;

  const root = target.getTrailer().get('Root');
  if (!root.get('AcroForm').isDictionary()) root.put('AcroForm', target.addObject(target.newDictionary()));
  const form = root.get('AcroForm');
  if (!form.get('Fields').isArray()) form.put('Fields', target.newArray());
  // The fonts that fields are written in.
  if (!form.get('DR').isDictionary()) form.put('DR', target.newDictionary());
  const fonts = form.get('DR').get('Font').isDictionary() ? form.get('DR').get('Font') : target.newDictionary();
  entry(from, 'DR', 'Font').forEach((font, name) => {
    if (fonts.get(name).isNull()) fonts.put(name, map.graftObject(font));
  });
  form.get('DR').put('Font', fonts);

  const fields = form.get('Fields');
  const names = new Set(listOf(fields).map((f) => (f.get('T').isString() ? f.get('T').asString() : '')));
  const done = new Set<number>();
  for (const widget of widgets) {
    let field = widget;
    for (let depth = 0; depth < 32 && field.get('Parent').isDictionary(); depth++) field = field.get('Parent');
    if (!field.isIndirect() || done.has(field.asIndirect())) continue;
    done.add(field.asIndirect());
    const copy = map.graftObject(field);
    for (const key of ['DA', 'Q']) {
      if (copy.get(key).isNull() && !from.get(key).isNull()) copy.put(key, map.graftObject(from.get(key)));
    }
    const name = field.get('T').isString() ? field.get('T').asString() : 'Field';
    let free = name;
    for (let n = 2; names.has(free); n++) free = `${name} (${n})`;
    if (free !== name) copy.put('T', target.newString(free));
    names.add(free);
    fields.push(copy);
  }
}
