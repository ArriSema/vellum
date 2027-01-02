import * as mupdf from 'mupdf';
import { describe, expect, it } from 'vitest';
import { MuPdfCore } from './mupdf-core';
import { lettersOutside } from './page-crop';

const open = (b: Uint8Array) => mupdf.Document.openDocument(b, 'application/pdf').asPDF()!;
const everything = (pdf: Uint8Array) => new TextDecoder('latin1').decode(open(pdf).saveToBuffer('decompress').asUint8Array());
const PAGE = '0.9 g 0 0 400 600 re f 0 g 1 0 0 RG 20 20 360 560 re S 300 10 40 5 re f BT /F 20 Tf 100 400 Td (KEEPME) Tj ET BT /F 20 Tf 100 40 Td (GONEBELOW) Tj ET BT /F 20 Tf 320 300 Td (EDGE) Tj ET BT /F 20 Tf 700 300 Td (OFFPAGE) Tj ET';

function pdf(rotate: 0 | 90 = 0, pages = 3): Uint8Array {
  const doc = new mupdf.PDFDocument();
  const font = doc.addSimpleFont(new mupdf.Font('Helvetica'));
  for (let i = 0; i < pages; i++) doc.insertPage(-1, doc.addPage([0, 0, 400, 600], rotate, { Font: { F: font } }, PAGE));
  return new Uint8Array(doc.saveToBuffer('').asUint8Array());
}
function load(bytes: Uint8Array): MuPdfCore {
  const core = new MuPdfCore(mupdf);
  core.loadBytes(bytes);
  return core;
}
const pixel = (core: MuPdfCore, page: number, x: number, y: number) => {
  const pix = new mupdf.Image(core.renderPagePng(page, 1).png).toPixmap();
  return [...pix.getPixels().subarray((y * pix.getWidth() + x) * pix.getNumberOfComponents()).subarray(0, 3)];
};

describe('cropping', () => {
  it('has a check that sees words left outside, even off the page or hidden by an earlier crop', () => {
    const core = load(pdf());
    const { bytes } = core.cropPages([0], [80, 150, 260, 350], false);
    const found = lettersOutside(open(bytes).loadPage(0) as mupdf.PDFPage, [0, 0, 180, 200]);
    for (const word of ['GONEBELOW', 'OFFPAGE']) expect(found).toContain(word);
    expect(found).not.toContain('KEEP');
  });

  it('hides what is outside, and can show it again', () => {
    const core = load(pdf());
    const { summary, bytes } = core.cropPages([0, 2], [80, 150, 260, 350], false);
    expect(summary.pages.map((p) => [Math.round(p.width), Math.round(p.height), p.cropped])).toEqual([[180, 200, true], [400, 600, false], [180, 200, true]]);
    expect(core.extractPageText(0)).toContain('KEEPME');
    // Only hidden: this is what the other way is for.
    expect(everything(bytes)).toContain('GONEBELOW');
    // A second crop goes by the page as it now is.
    const again = core.cropPages([0], [10, 10, 110, 110], false).summary.pages[0];
    expect([again.width, again.height]).toEqual([100, 100]);
    const whole = core.uncropPages([0]).summary.pages[0];
    expect([whole.width, whole.height, whole.cropped]).toEqual([400, 600, false]);
  });

  it.each([0, 90] as const)('takes what is outside out of the file, on a page turned by %i', (rotate) => {
    const core = load(pdf(rotate));
    // KEEPME stands at 100,400 from the bottom left.
    const keep: [number, number, number, number] = rotate === 0 ? [80, 150, 330, 350] : [250, 80, 450, 330];
    core.addComment(0, rotate === 0 ? [20, 560] : [40, 20], 'NOTEOUTSIDE', '#FFD54A');
    core.addComment(0, rotate === 0 ? [200, 250] : [350, 200], 'NOTEINSIDE', '#FFD54A');
    const { summary, bytes } = core.cropPages([0], keep, true);
    const first = everything(new MuPdfCore(mupdf).combineFiles([{ name: 'a', kind: 'pdf', bytes: core.extractPages([0]) }]).bytes);
    expect(first).toContain('KEEPME');
    for (const word of ['GONEBELOW', 'OFFPAGE', 'NOTEOUTSIDE']) expect(first).not.toContain(word);
    expect(summary.notes.map((n) => n.contents)).toEqual(['NOTEINSIDE']);
    expect(summary.pages[0].cropped).toBe(false);
    expect(open(bytes).findPage(0).get('CropBox').isNull()).toBe(true);
    expect([summary.pages[0].width, summary.pages[0].height].map(Math.round)).toEqual(rotate === 0 ? [250, 200] : [200, 250]);
    // The coloured background, which runs past the edge, is still there.
    expect(pixel(core, 0, 5, 5).every((v) => Math.abs(v - 230) < 3)).toBe(true);
    // Other pages that share its parts are as they were.
    expect(core.extractPageText(1)).toContain('GONEBELOW');
  });

  it('takes out the pixels of a picture that are outside', () => {
    const doc = new mupdf.PDFDocument();
    const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 200, 200], false);
    pix.clear(90);
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, { XObject: { P: doc.addImage(new mupdf.Image(pix)) } }, 'q 200 0 0 200 0 0 cm /P Do Q'));
    const core = load(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
    const { bytes } = core.cropPages([0], [50, 50, 150, 150], true);
    expect(pixel(core, 0, 50, 50)).toEqual([90, 90, 90]);
    const after = open(bytes);
    const pictures: number[] = [];
    after.findPage(0).get('Resources').get('XObject').forEach((x) => {
      const p = after.loadImage(x).toPixmap();
      pictures.push(p.getPixels()[0], p.getPixels()[(100 * p.getWidth() + 100) * p.getNumberOfComponents()]);
    });
    expect(pictures[0]).not.toBe(90);
    expect(pictures[1]).toBe(90);
  });
});

describe('bookmarks', () => {
  const list = (core: MuPdfCore) => core.getSummary().outline.map((o) => `${o.title}@${o.target?.pageIndex}`);
  it('adds them in the order of the pages, renames and deletes them', () => {
    const core = load(pdf());
    core.editOutline({ kind: 'add', title: 'Third', pageIndex: 2 });
    core.editOutline({ kind: 'add', title: 'Première, 漢', pageIndex: 0 });
    core.editOutline({ kind: 'add', title: 'Second', pageIndex: 1 });
    core.editOutline({ kind: 'add', title: 'Third again', pageIndex: 2 });
    expect(list(core)).toEqual(['Première, 漢@0', 'Second@1', 'Third@2', 'Third again@2']);
    core.editOutline({ kind: 'rename', path: [2], title: 'Last' });
    core.editOutline({ kind: 'delete', path: [0] });
    expect(list(core)).toEqual(['Second@1', 'Last@2', 'Third again@2']);
    // They follow their pages.
    core.reorderPages([2, 1, 0]);
    expect(list(core)).toEqual(['Second@1', 'Last@0', 'Third again@0']);
    for (let i = 0; i < 3; i++) core.editOutline({ kind: 'delete', path: [0] });
    expect(list(core)).toEqual([]);
    expect(() => core.editOutline({ kind: 'delete', path: [0] })).toThrow();
  });
  it('reaches those under others, and leaves where they lead alone', () => {
    const doc = open(pdf());
    const uri = (page: number, y: number) => doc.formatLinkURI({ type: 'XYZ', chapter: 0, page, x: 0, y, zoom: 0, width: 0, height: 0 });
    const at = doc.outlineIterator();
    at.insert({ title: 'A', uri: uri(0, 0), open: true });
    at.insert({ title: 'B', uri: uri(1, 0), open: true });
    at.prev();
    at.down();
    at.insert({ title: 'B1', uri: uri(1, 100), open: false });
    at.insert({ title: 'B2', uri: uri(1, 200), open: false });
    const core = load(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
    core.editOutline({ kind: 'rename', path: [1, 1], title: 'B2 renamed' });
    core.editOutline({ kind: 'delete', path: [1, 0] });
    const [, b] = core.getSummary().outline;
    expect(b.children.map((c) => [c.title, c.target?.pageIndex, Math.round(c.target!.y)])).toEqual([['B2 renamed', 1, 200]]);
  });
});

describe('a copy to hand over', () => {
  function marked(): MuPdfCore {
    const doc = open(pdf(0, 1));
    const page = doc.loadPage(0) as mupdf.PDFPage;
    const box = doc.addObject({ Type: 'Annot', Subtype: 'Widget', FT: 'Tx', T: doc.newString('name'), Rect: [100, 200, 300, 225], F: 4, P: page.getObject() });
    const annots = doc.newArray();
    annots.push(box);
    page.getObject().put('Annots', annots);
    const fields = doc.newArray();
    fields.push(box);
    const helv = doc.addSimpleFont(new mupdf.Font('Helvetica'));
    doc.getTrailer().get('Root').put('AcroForm', doc.addObject({ Fields: fields, DA: doc.newString('/Helv 12 Tf 0 g'), DR: { Font: { Helv: helv } } }));
    page.createLink([10, 10, 60, 60], 'https://example.com/');
    const core = load(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
    core.fillField(0, core.getSummary().fields[0].index, 'name', 'ANSWER');
    const line = core.getPageStructure(0).lines.findIndex((l) => l.text.includes('KEEPME'));
    core.addMarkup('Highlight', [{ pageIndex: 0, line, start: 0, end: 6 }], '#FFD54A', 'SAIDONWORDS');
    core.addComment(0, [200, 300], 'SAIDINNOTE', '#FFD54A');
    return core;
  }

  it('fixes answers and mark-up into the page, and keeps links', () => {
    const core = marked();
    const before = core.getBytes();
    const copy = core.protectedCopy({ flatten: true, password: '' });
    const flat = load(copy);
    expect([flat.getSummary().fields.length, flat.getSummary().notes.length]).toEqual([0, 0]);
    expect(flat.extractPageText(0)).toContain('ANSWER');
    expect(flat.getPageStructure(0).links.map((l) => l.href)).toEqual(['https://example.com/']);
    for (const word of ['SAIDONWORDS', 'SAIDINNOTE']) expect(everything(copy)).not.toContain(word);
    // The highlight can still be seen.
    const px = new mupdf.Image(flat.renderPagePng(0, 1).png).toPixmap();
    let yellow = 0;
    for (let i = 0, p = px.getPixels(); i < p.length; i += px.getNumberOfComponents()) if (p[i] > 180 && p[i + 1] > 150 && p[i + 2] < 130) yellow++;
    expect(yellow).toBeGreaterThan(300);
    expect(core.getBytes()).toEqual(before);
  });

  it.each(['simple', 'a=b', 'é漢x', 'two words', 'x"y\\z'])('opens only with its password: %s', (password) => {
    const core = marked();
    const copy = core.protectedCopy({ flatten: false, password });
    expect(new TextDecoder('latin1').decode(copy)).not.toContain('SAIDINNOTE');
    expect(() => load(copy)).toThrow(/password/);
    expect(() => new MuPdfCore(mupdf).loadBytes(copy, 'wrong')).toThrow(/password/);
    expect(new MuPdfCore(mupdf).loadBytes(copy, password).notes).toHaveLength(2);
  });

  it('refuses a password it could not set as given', () => {
    expect(() => marked().protectedCopy({ flatten: false, password: 'a,b' })).toThrow(/comma/);
    expect(() => marked().protectedCopy({ flatten: false, password: '漢'.repeat(50) })).toThrow(/too long/);
  });
});
