import * as mupdf from 'mupdf';
import { describe, expect, it } from 'vitest';
import { MuPdfCore } from './mupdf-core';
import { PdfRect } from './pdf-models';

function blank(rotate = 0): MuPdfCore {
  const doc = new mupdf.PDFDocument();
  for (let i = 0; i < 2; i++) doc.insertPage(-1, doc.addPage([0, 0, 400, 600], rotate, {}, ''));
  const core = new MuPdfCore(mupdf);
  core.loadBytes(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
  return core;
}
const everything = (core: MuPdfCore) =>
  new TextDecoder('latin1').decode(mupdf.Document.openDocument(core.getBytes(), 'application/pdf').asPDF()!.saveToBuffer('decompress').asUint8Array());
const list = (core: MuPdfCore) => core.getSummary().fields.map((f) => `${f.pageIndex} ${f.kind} ${f.name}=${f.kind === 'checkbox' ? f.checked : f.value}`);
/** Dark dots inside a box, as the page is drawn. */
function ink(core: MuPdfCore, page: number, [x0, y0, x1, y1]: PdfRect): number {
  const pix = new mupdf.Image(core.renderPagePng(page, 1).png).toPixmap();
  const [w, n, px] = [pix.getWidth(), pix.getNumberOfComponents(), pix.getPixels()];
  let dark = 0;
  for (let y = Math.ceil(y0) + 2; y < y1 - 2; y++) for (let x = Math.ceil(x0) + 2; x < x1 - 2; x++) if (px[(y * w + x) * n] < 110) dark++;
  return dark;
}

describe('making a form', () => {
  it.each([0, 90, 180, 270])('puts fields where they are drawn and the right way up, on a page turned by %i', (rotate) => {
    const core = blank(rotate);
    const text: PdfRect = [40, 50, 240, 70];
    const tick: PdfRect = [40, 90, 54, 104];
    core.addField(0, 'text', text);
    core.addField(0, 'checkbox', tick);
    const [a, b] = core.getSummary().fields;
    for (const [field, rect] of [[a, text], [b, tick]] as const) field.rect.forEach((v, i) => expect(v).toBeCloseTo(rect[i], 0));
    expect(ink(core, 0, text) + ink(core, 0, tick)).toBe(0);
    core.fillField(0, 0, 'Text 1', 'Hello');
    core.fillField(0, 1, 'Tick box 1', true);
    expect(ink(core, 0, tick)).toBeGreaterThan(5);
    // Set from the left of the box as it is seen.
    expect(ink(core, 0, [40, 50, 90, 70])).toBeGreaterThan(20);
    expect(ink(core, 0, [140, 50, 240, 70])).toBe(0);
  });

  it('names each differently, and takes several lines in a tall one', () => {
    const core = blank();
    core.addField(0, 'text', [40, 50, 240, 70]);
    core.addField(1, 'text', [40, 50, 240, 150]);
    core.addField(0, 'choice', [40, 200, 240, 220]);
    expect(list(core)).toEqual(['0 text Text 1=', '0 choice List 1=', '1 text Text 2=']);
    expect(core.getSummary().fields.map((f) => f.multiline)).toEqual([false, false, true]);
  });

  it('changes a name, a place, and choices, keeping what was filled in where it can', () => {
    const core = blank();
    core.addField(0, 'text', [40, 50, 240, 70]);
    core.addField(0, 'choice', [40, 200, 240, 220]);
    core.fillField(0, 0, 'Text 1', 'Kept');
    core.changeField(0, 0, 'Text 1', { name: 'Full name', rect: [60, 300, 360, 330] });
    core.changeField(0, 1, 'List 1', { options: ['Durban', ' Cape Town ', '', 'Durban', 'Pretoria'] });
    let [name, city] = core.getSummary().fields;
    expect([name.name, name.value, Math.round(name.rect[0]), Math.round(name.rect[3])]).toEqual(['Full name', 'Kept', 60, 330]);
    expect(ink(core, 0, [60, 300, 120, 330])).toBeGreaterThan(20);
    expect(ink(core, 0, [40, 50, 240, 70])).toBe(0);
    expect(city.options.map((o) => o.value)).toEqual(['Durban', 'Cape Town', 'Pretoria']);
    core.fillField(0, 1, 'List 1', 'Pretoria');
    core.changeField(0, 1, 'List 1', { options: ['Pretoria', 'Gqeberha'] });
    expect(list(core)[1]).toBe('0 choice List 1=Pretoria');
    core.changeField(0, 1, 'List 1', { options: ['Gqeberha'] });
    expect(list(core)[1]).toBe('0 choice List 1=');
    expect(everything(core)).not.toContain('Pretoria');
    core.changeField(0, 0, 'Full name', { multiline: true });
    [name, city] = core.getSummary().fields;
    expect([name.multiline, name.value]).toEqual([true, 'Kept']);
  });

  it('refuses a name that is taken, empty, or has a full stop', () => {
    const core = blank();
    core.addField(0, 'text', [40, 50, 240, 70]);
    core.addField(1, 'text', [40, 50, 240, 70]);
    for (const [name, why] of [['Text 2', /another field/], [' ', /needs a name/], ['a.b', /full stop/]] as const) {
      expect(() => core.changeField(0, 0, 'Text 1', { name })).toThrow(why);
    }
    core.changeField(0, 0, 'Text 1', { name: 'Text 1' });
    expect(list(core)).toEqual(['0 text Text 1=', '1 text Text 2=']);
  });

  it('deletes a field with its value, and the form with the last one', () => {
    const core = blank();
    core.addField(0, 'text', [40, 50, 240, 70]);
    core.addField(0, 'text', [40, 90, 240, 110]);
    core.fillField(0, 0, 'Text 1', 'SECRETWORD');
    core.deleteField(0, 0, 'Text 1');
    expect(list(core)).toEqual(['0 text Text 2=']);
    expect(everything(core)).not.toContain('SECRETWORD');
    core.deleteField(0, 0, 'Text 2');
    expect(everything(core)).not.toContain('AcroForm');
  });

  it('makes fields that the rest of Vellum treats as any other', () => {
    const core = blank();
    core.addField(0, 'text', [40, 50, 240, 70]);
    core.fillField(0, 0, 'Text 1', 'ANSWER');
    const copy = new MuPdfCore(mupdf);
    copy.loadBytes(core.extractPages([0]));
    expect(list(copy)).toEqual(['0 text Text 1=ANSWER']);
    copy.loadBytes(core.protectedCopy({ flatten: true, password: '' }));
    expect(list(copy)).toEqual([]);
    expect(copy.extractPageText(0)).toContain('ANSWER');
    // In a cropped page too, where a place on the page is not that place in the file.
    core.cropPages([1], [100, 100, 300, 300], false);
    core.addField(1, 'checkbox', [10, 20, 24, 34]);
    core.getSummary().fields.at(-1)!.rect.forEach((v, i) => expect(v).toBeCloseTo([10, 20, 24, 34][i], 0));
  });
});
