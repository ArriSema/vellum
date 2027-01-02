import type * as MuPdfNamespace from 'mupdf';
import { NewFieldKind, PdfRect } from './pdf-models';
import { leaveFormAlone } from './page-copy';
import { entry, listOf, setAnnots } from './pdf-objects';

type Doc = MuPdfNamespace.PDFDocument;
type Obj = MuPdfNamespace.PDFObject;
type Page = MuPdfNamespace.PDFPage;

export interface FieldChange {
  rect?: PdfRect;
  name?: string;
  multiline?: boolean;
  options?: string[];
}

const MULTILINE = 1 << 12;
const COMBO = 1 << 17;
const NAMES: Record<NewFieldKind, string> = { text: 'Text', checkbox: 'Tick box', choice: 'List' };

/** A box on the page as shown, as the file has it: from the bottom, and not turned. */
function inFile(page: Page, [x0, y0, x1, y1]: PdfRect): number[] {
  const [a, b, c, d, e, f] = page.getTransform();
  const det = a * d - b * c;
  const back = (x: number, y: number) => [(d * (x - e) - c * (y - f)) / det, (a * (y - f) - b * (x - e)) / det];
  const [[ax, ay], [bx, by]] = [back(x0, y0), back(x1, y1)];
  return [Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)].map((v) => Math.round(v * 100) / 100);
}

/** The document's form, made if it has none, with the fonts that fields are drawn in. */
function formOf(mupdf: typeof MuPdfNamespace, doc: Doc): Obj {
  const root = doc.getTrailer().get('Root');
  if (!root.get('AcroForm').isDictionary()) root.put('AcroForm', doc.addObject(doc.newDictionary()));
  const form = root.get('AcroForm');
  if (!form.get('Fields').isArray()) form.put('Fields', doc.newArray());
  if (form.get('DA').isNull()) form.put('DA', doc.newString('/Helv 11 Tf 0 g'));
  if (!form.get('DR').isDictionary()) form.put('DR', doc.newDictionary());
  if (!form.get('DR').get('Font').isDictionary()) form.get('DR').put('Font', doc.newDictionary());
  const fonts = form.get('DR').get('Font');
  for (const [key, font] of [['Helv', 'Helvetica'], ['ZaDb', 'ZapfDingbats']]) {
    if (fonts.get(key).isNull()) fonts.put(key, doc.addSimpleFont(new mupdf.Font(font)));
  }
  // A second copy of the form that some programs keep, which would not have what is changed here.
  form.delete('XFA');
  return form;
}

function namesIn(doc: Doc, except?: Obj): Set<string> {
  const names = new Set<string>();
  for (let p = 0; p < doc.countPages(); p++) {
    for (const widget of (doc.loadPage(p) as Page).getWidgets()) {
      if (!except || namedBy(widget.getObject()).asIndirect() !== except.asIndirect()) names.add(widget.getName());
    }
  }
  return names;
}

/** The part of a field that holds its name: the box itself, or one above it that several boxes share. */
function namedBy(widget: Obj): Obj {
  let at = widget;
  while (at.get('T').isNull() && at.get('Parent').isDictionary()) at = at.get('Parent');
  return at;
}

const sizeFor = (rect: PdfRect): number => Math.round(Math.max(5, Math.min(11, (rect[3] - rect[1]) * 0.62)) * 10) / 10;

/** Puts a new, empty field on a page. */
export function addField(mupdf: typeof MuPdfNamespace, doc: Doc, pageIndex: number, kind: NewFieldKind, rect: PdfRect): void {
  const form = formOf(mupdf, doc);
  const page = doc.loadPage(pageIndex) as Page;
  const turned = page.getObject().getInheritable('Rotate');
  const names = namesIn(doc);
  let n = 1;
  while (names.has(`${NAMES[kind]} ${n}`)) n++;

  // Tall enough for more than two lines, it is meant for them.
  const flags = kind === 'choice' ? COMBO : kind === 'text' && rect[3] - rect[1] > 34 ? MULTILINE : 0;
  const widget = doc.addObject({
    Type: 'Annot',
    Subtype: 'Widget',
    FT: { text: 'Tx', checkbox: 'Btn', choice: 'Ch' }[kind],
    Ff: flags,
    // To be printed.
    F: 4,
    Rect: inFile(page, rect),
    T: doc.newString(`${NAMES[kind]} ${n}`),
    DA: doc.newString(kind === 'checkbox' ? '/ZaDb 0 Tf 0 g' : `/Helv ${flags & MULTILINE ? 11 : sizeFor(rect)} Tf 0 g`),
    MK: { R: turned.isNull() ? 0 : ((turned.asNumber() % 360) + 360) % 360, BC: [0.5] },
    BS: { W: 1, S: 'S' }
  });
  widget.put('P', page.getObject());
  if (kind === 'checkbox') {
    widget.get('MK').put('CA', doc.newString('4'));
    widget.put('AS', doc.newName('Off'));
  }
  if (kind === 'choice') widget.put('Opt', doc.newArray());
  setAnnots(doc, page.getObject(), [...listOf(page.getObject().get('Annots')), widget]);
  form.get('Fields').push(widget);
  // Tab goes across and down, whatever order the fields were made in.
  if (page.getObject().get('Tabs').isNull()) page.getObject().put('Tabs', doc.newName('R'));
  redraw(doc, pageIndex);
}

/** Draws the fields on a page that have no picture of their own yet. */
function redraw(doc: Doc, pageIndex: number): void {
  const page = doc.loadPage(pageIndex) as Page;
  for (const widget of page.getWidgets()) if (widget.getObject().get('AP').isNull()) widget.update();
  page.update();
}

function widgetAt(doc: Doc, pageIndex: number, index: number, name: string): MuPdfNamespace.PDFWidget {
  const widget = (doc.loadPage(pageIndex) as Page).getWidgets()[index];
  if (!widget || widget.getName() !== name) throw new Error('That field has changed. Try again.');
  return widget;
}

export function changeField(mupdf: typeof MuPdfNamespace, doc: Doc, pageIndex: number, index: number, name: string, change: FieldChange): void {
  formOf(mupdf, doc);
  const widget = widgetAt(doc, pageIndex, index, name);
  const obj = widget.getObject();
  // One whose choices read otherwise than they are kept is drawn by the words, which cannot be told from its value.
  const codes = widget.isChoice() && widget.getOptions(true).some((v, i) => v !== widget.getOptions()[i]);
  let fresh = false;

  if (change.name !== undefined) {
    const typed = change.name.trim();
    if (!typed) throw new Error('A field needs a name.');
    if (typed.includes('.')) throw new Error('A field name cannot have a full stop in it.');
    const owner = namedBy(obj);
    const full = [...name.split('.').slice(0, -1), typed].join('.');
    if (namesIn(doc, owner).has(full)) throw new Error(`There is another field called ${typed}. Fields with one name would always say the same.`);
    owner.put('T', doc.newString(typed));
  }
  if (change.rect) {
    const before = widget.getBounds() as PdfRect;
    obj.put('Rect', inFile(doc.loadPage(pageIndex) as Page, change.rect).reduce((list, v) => (list.push(doc.newReal(v)), list), doc.newArray()));
    const grown = Math.abs(change.rect[2] - change.rect[0] - (before[2] - before[0])) > 0.5 || Math.abs(change.rect[3] - change.rect[1] - (before[3] - before[1])) > 0.5;
    fresh ||= grown && (widget.isText() || (widget.isChoice() && !codes));
  }
  if (change.multiline !== undefined && widget.isText()) {
    const flags = widget.getFieldFlags();
    obj.put('Ff', doc.newInteger(change.multiline ? flags | MULTILINE : flags & ~MULTILINE));
    fresh = true;
  }
  if (change.options && widget.isChoice()) {
    const list = doc.newArray();
    const options = [...new Set(change.options.map((o) => o.trim()).filter(Boolean))];
    options.forEach((o) => list.push(doc.newString(o)));
    let owner = obj;
    while (owner.get('Opt').isNull() && owner.get('Parent').isDictionary()) owner = owner.get('Parent');
    owner.put('Opt', list);
    if (!options.includes(widget.getValue())) for (const at of [obj, owner]) ['V', 'DV', 'I'].forEach((key) => at.delete(key));
    fresh = true;
  }
  if (fresh) obj.delete('AP');
  redraw(doc, pageIndex);
}

export function deleteField(doc: Doc, pageIndex: number, index: number, name: string): void {
  const obj = widgetAt(doc, pageIndex, index, name).getObject();
  const page = doc.findPage(pageIndex);
  setAnnots(doc, page, listOf(page.get('Annots')).filter((a) => a.asIndirect() !== obj.asIndirect()));
  leaveFormAlone(doc, obj);
  const form = entry(doc.getTrailer(), 'Root', 'AcroForm');
  if (form.isDictionary() && listOf(form.get('Fields')).length === 0) doc.getTrailer().get('Root').delete('AcroForm');
}
