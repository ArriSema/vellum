import * as mupdf from 'mupdf';
import { describe, expect, it } from 'vitest';
import { MuPdfCore } from './mupdf-core';
import { plainJpeg } from './jpeg';

type Colour = [number, number, number];
const RED: Colour = [220, 20, 20];
const GREEN: Colour = [20, 200, 20];
const BLUE: Colour = [20, 20, 220];
const YELLOW: Colour = [230, 220, 20];
const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
const open = (b: Uint8Array) => mupdf.Document.openDocument(b, 'application/pdf').asPDF()!;

function picture(w: number, h: number, at: (x: number, y: number) => Colour): mupdf.Pixmap {
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], false);
  const px = pix.getPixels();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(at(x, y), (y * w + x) * 3);
  return pix;
}

/** Four corners, each of its own colour: top left, top right, bottom left, bottom right. */
const corners = (w: number, h: number) => picture(w, h, (x, y) => (y < h / 2 ? (x < w / 2 ? RED : GREEN) : x < w / 2 ? BLUE : YELLOW));

/** A photo as a phone saves it: with a way up, a place, a comment, and a film after the end. */
function photo(orientation: number): Uint8Array {
  const jpeg = new Uint8Array(corners(240, 160).asJPEG(92));
  const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
  const body = [...'Exif\0\0'].map((c) => c.charCodeAt(0)).concat(tiff, [...'GPS 29.85S 31.02E'].map((c) => c.charCodeAt(0)));
  const part = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255, ...data];
  const note = [...'taken at home'].map((c) => c.charCodeAt(0));
  const film = [...'ftypmp4 film with sound'].map((c) => c.charCodeAt(0));
  return new Uint8Array([...jpeg.subarray(0, 2), ...part(0xe1, body), ...part(0xfe, note), ...jpeg.subarray(2), ...film]);
}

function cornersShown(core: MuPdfCore, page: number): string[] {
  const pix = new mupdf.Image(core.renderPagePng(page, 1).png).toPixmap();
  const [w, h, n] = [pix.getWidth(), pix.getHeight(), pix.getNumberOfComponents()];
  const px = pix.getPixels();
  const near = (x: number, y: number) => {
    const [r, g, b] = px.subarray((Math.floor(y * h) * w + Math.floor(x * w)) * n);
    return r > 150 ? (g > 150 ? 'yellow' : 'red') : g > 150 ? 'green' : 'blue';
  };
  return [near(0.2, 0.2), near(0.8, 0.2), near(0.2, 0.8), near(0.8, 0.8)];
}

describe('pictures as pages', () => {
  // Where the standard puts the stored picture's corners, for each of the eight ways round.
  it.each([
    [1, 'red green blue yellow'],
    [2, 'green red yellow blue'],
    [3, 'yellow blue green red'],
    [4, 'blue yellow red green'],
    [5, 'red blue green yellow'],
    [6, 'blue red yellow green'],
    [7, 'yellow green blue red'],
    [8, 'green yellow red blue']
  ])('shows a photo the right way up, taken way %i round', (orientation, expected) => {
    const core = new MuPdfCore(mupdf);
    const { summary } = core.combineFiles([{ name: 'a.jpg', kind: 'picture', bytes: photo(orientation) }]);
    expect(cornersShown(core, 0).join(' ')).toBe(expected);
    expect(summary.pages[0].width > summary.pages[0].height).toBe(orientation < 5);
  });

  it('keeps the photo exactly, and nothing a phone added to it', () => {
    const { bytes } = plainJpeg(photo(6));
    for (const secret of ['Exif', 'GPS', 'taken at home', 'film']) expect(latin(bytes)).not.toContain(secret);
    const pixels = (b: Uint8Array) => new mupdf.Image(b).toPixmap().getPixels();
    expect(pixels(bytes)).toEqual(pixels(new Uint8Array(corners(240, 160).asJPEG(92))));
    const core = new MuPdfCore(mupdf);
    const pdf = core.combineFiles([{ name: 'a.jpg', kind: 'picture', bytes: photo(6) }]).bytes;
    for (const secret of ['Exif', 'GPS', 'taken at home', 'film']) expect(latin(pdf)).not.toContain(secret);
    // As it was, not squeezed again.
    expect(latin(pdf)).toContain(latin(bytes));
  });

  it('puts several files together in order, and changes nothing if one cannot be read', () => {
    const core = new MuPdfCore(mupdf);
    const sample = core.loadSampleDocument().bytes;
    const png = new Uint8Array(corners(60, 90).asPNG());
    const made = core.combineFiles([
      { name: 'b.png', kind: 'picture', bytes: png },
      { name: 's.pdf', kind: 'pdf', bytes: sample },
      { name: 'a.jpg', kind: 'picture', bytes: photo(1) }
    ]);
    expect(made.summary.pages.map((p) => p.width > p.height)).toEqual([false, false, false, false, true]);
    expect(core.addFiles([{ name: 's.pdf', kind: 'pdf', bytes: sample }]).addedPages).toBe(3);
    const broken = { name: 'broken.jpg', kind: 'picture' as const, bytes: new Uint8Array([0xff, 0xd8, 0xff, 1, 2]) };
    expect(() => core.addFiles([{ name: 'b.png', kind: 'picture', bytes: png }, broken])).toThrow(/broken\.jpg/);
    expect(() => core.combineFiles([broken])).toThrow(/broken\.jpg/);
    expect(core.getSummary().pageCount).toBe(8);
  });
});

describe('a smaller copy', () => {
  // Something with the detail of a photo, too large for how it is shown.
  const scene = (w: number, h: number) =>
    picture(w, h, (x, y) => [128 + 90 * Math.sin(x / 37) + ((x * 7 + y * 13) % 23), 128 + 80 * Math.cos(y / 29) + ((x * 5) % 19), (x + y) % 200]);

  function withPictures(draw: (doc: mupdf.PDFDocument, add: (name: string, ref: mupdf.PDFObject) => void) => string): Uint8Array {
    const doc = new mupdf.PDFDocument();
    const pictures = doc.newDictionary();
    const fonts = doc.newDictionary();
    fonts.put('F', doc.addSimpleFont(new mupdf.Font('Helvetica')));
    const resources = doc.newDictionary();
    const content = draw(doc, (name, ref) => pictures.put(name, ref));
    resources.put('XObject', pictures);
    resources.put('Font', fonts);
    doc.insertPage(-1, doc.addPage([0, 0, 595, 842], 0, resources, `${content} BT /F 12 Tf 60 800 Td (Words stay words) Tj ET`));
    return new Uint8Array(doc.saveToBuffer('compress').asUint8Array());
  }
  const pictureIn = (pdf: Uint8Array, name: string) => open(pdf).loadPage(0).getObject().get('Resources').get('XObject').get(name);

  it('brings a large photo down, keeps the words, and looks the same', () => {
    const before = withPictures((doc, add) => {
      add('P', doc.addImage(new mupdf.Image(new Uint8Array(scene(1600, 1200).asJPEG(95)))));
      return 'q 288 0 0 216 60 500 cm /P Do Q';
    });
    const core = new MuPdfCore(mupdf);
    const steps: number[] = [];
    const good = core.compress(before, 'good', (done) => steps.push(done));
    const least = core.compress(before, 'least');
    expect(good.length).toBeLessThan(before.length * 0.5);
    expect(least.length).toBeLessThan(good.length);
    // 288 points is four inches.
    expect(pictureIn(good, 'P').get('Width').asNumber()).toBe(680);
    expect(pictureIn(least, 'P').get('Width').asNumber()).toBe(400);
    const look = (pdf: Uint8Array) => {
      core.loadBytes(pdf);
      expect(core.extractPageText(0)).toContain('Words stay words');
      return new mupdf.Image(core.renderPagePng(0, 0.5).png).toPixmap().getPixels();
    };
    const [a, b] = [look(before), look(good)];
    expect(a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length).toBeLessThan(2);
  });

  it('leaves alone what would suffer: black and white, flat drawings, inks, and anything that would grow', () => {
    const bw = (doc: mupdf.PDFDocument) => {
      const ref = doc.addStream(new Uint8Array(200 * 1600).map((_, i) => (i * 37) & 255), {});
      for (const [k, v] of Object.entries({ Width: 1600, Height: 1600, BitsPerComponent: 1 })) ref.put(k, doc.newInteger(v));
      ref.put('Type', doc.newName('XObject'));
      ref.put('Subtype', doc.newName('Image'));
      ref.put('ColorSpace', doc.newName('DeviceGray'));
      return ref;
    };
    const before = withPictures((doc, add) => {
      add('B', bw(doc));
      add('D', doc.addImage(new mupdf.Image(corners(400, 400))));
      const ink = bw(doc);
      ink.writeStream(new Uint8Array(100 * 100 * 4).map((_, i) => (i * 31) & 255));
      for (const [k, v] of Object.entries({ Width: 100, Height: 100, BitsPerComponent: 8 })) ink.put(k, doc.newInteger(v));
      ink.put('ColorSpace', doc.newName('DeviceCMYK'));
      add('C', ink);
      return 'q 72 0 0 72 60 500 cm /B Do Q q 200 0 0 200 200 500 cm /D Do Q q 20 0 0 20 200 400 cm /C Do Q';
    });
    const after = new MuPdfCore(mupdf).compress(before, 'least');
    for (const name of ['B', 'D', 'C']) {
      expect(pictureIn(after, name).get('Width').asNumber()).toBe(pictureIn(before, name).get('Width').asNumber());
      expect(pictureIn(after, name).readStream().asUint8Array()).toEqual(pictureIn(before, name).readStream().asUint8Array());
    }
    expect(after.length).toBeLessThanOrEqual(before.length);
  });

  it('keeps what is see-through in a picture', () => {
    const before = withPictures((doc, add) => {
      const mask = new mupdf.Pixmap(mupdf.ColorSpace.DeviceGray, [0, 0, 1200, 1200], false);
      const px = mask.getPixels();
      for (let i = 0; i < px.length; i++) px[i] = i % 1200 < 600 ? 255 : 0;
      const ref = doc.addImage(new mupdf.Image(scene(1200, 1200)));
      ref.put('SMask', doc.addImage(new mupdf.Image(mask)));
      add('M', ref);
      return '0 0 1 rg 60 400 200 200 re f q 200 0 0 200 60 400 cm /M Do Q';
    });
    const core = new MuPdfCore(mupdf);
    const after = core.compress(before, 'good');
    expect(after.length).toBeLessThan(before.length * 0.5);
    expect(pictureIn(after, 'M').get('SMask').isNull()).toBe(false);
    core.loadBytes(after);
    const pix = new mupdf.Image(core.renderPagePng(0, 1).png).toPixmap();
    const at = (x: number, y: number) => [...pix.getPixels().subarray((y * pix.getWidth() + x) * pix.getNumberOfComponents()).subarray(0, 3)];
    // The half with nothing in it shows the blue behind.
    expect(at(220, 340)).toEqual([0, 0, 255]);
    expect(at(100, 340)).not.toEqual([0, 0, 255]);
  });
});

describe('pages as pictures', () => {
  it('draws a page at the size asked for, in either format, and says how large it is meant to be', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();
    const png = new mupdf.Image(core.renderPicture(0, 150, 'png'));
    expect([png.getWidth(), png.getHeight(), png.getXResolution()]).toEqual([1275, 1650, 150]);
    expect(new mupdf.Image(core.renderPicture(0, 300, 'jpg')).getWidth()).toBe(2550);
  });
});

describe('copying pages', () => {
  const sample = new MuPdfCore(mupdf).loadSampleDocument().bytes;
  /** A page whose three boxes are `own`, `shared` (also on the next page) and one of its own on the second page. */
  function form(): Uint8Array {
    const doc = new mupdf.PDFDocument();
    const font = doc.addSimpleFont(new mupdf.Font('Helvetica'));
    for (let p = 0; p < 2; p++) doc.insertPage(-1, doc.addPage([0, 0, 400, 400], 0, {}, `% page ${p} text`));
    const box = (page: number, y: number, more: object) => {
      const ref = doc.addObject({ Type: 'Annot', Subtype: 'Widget', Rect: [50, y, 250, y + 20], F: 4, P: doc.findPage(page), ...more });
      const list = doc.findPage(page).get('Annots');
      const annots = list.isArray() ? list : doc.newArray();
      annots.push(ref);
      doc.findPage(page).put('Annots', annots);
      return ref;
    };
    const text = (name: string) => ({ FT: 'Tx', T: doc.newString(name) });
    const shared = doc.addObject(text('shared'));
    const kids = doc.newArray();
    for (const p of [0, 1]) {
      const kid = box(p, 100, {});
      kid.put('Parent', shared);
      kids.push(kid);
    }
    shared.put('Kids', kids);
    const fields = doc.newArray();
    [box(0, 50, text('own')), shared, box(1, 50, text('second'))].forEach((f) => fields.push(f));
    doc.getTrailer().get('Root').put('AcroForm', doc.addObject({ Fields: fields, DA: doc.newString('/Helv 12 Tf 0 g'), DR: { Font: { Helv: font } } }));
    (doc.loadPage(0) as mupdf.PDFPage).createLink([50, 300, 90, 320], doc.formatLinkURI({ type: 'XYZ', chapter: 0, page: 1, x: 0, y: 120, zoom: 0, width: 0, height: 0 }));
    (doc.loadPage(0) as mupdf.PDFPage).createLink([100, 300, 190, 320], 'https://example.com/');
    return new Uint8Array(doc.saveToBuffer('').asUint8Array());
  }
  function filled(): MuPdfCore {
    const core = new MuPdfCore(mupdf);
    core.loadBytes(form());
    for (const [name, value] of Object.entries({ own: 'OWNVALUE', shared: 'SHAREDVALUE', second: 'SECONDVALUE' })) {
      const field = core.getSummary().fields.find((f) => f.name === name)!;
      core.fillField(field.pageIndex, field.index, name, value);
    }
    core.addComment(0, [200, 200], 'FIRSTNOTE', '#FFD54A');
    core.addComment(1, [200, 200], 'SECONDNOTE', '#FFD54A');
    return core;
  }
  /** Everything in a file, unpacked. */
  const everything = (pdf: Uint8Array) => latin(new Uint8Array(open(pdf).saveToBuffer('decompress,ascii=no').asUint8Array()));
  const values = (core: MuPdfCore) => core.getSummary().fields.map((f) => `${f.pageIndex} ${f.name}=${f.value}`).sort();

  it('takes comments, links and form fields along, and nothing from the pages left behind', () => {
    const core = filled();
    const whole = everything(core.getBytes());
    for (const word of ['OWNVALUE', 'SHAREDVALUE', 'SECONDVALUE', 'FIRSTNOTE', 'SECONDNOTE']) expect(whole).toContain(word);
    const one = core.extractPages([0]);
    for (const word of ['SECONDVALUE', 'SECONDNOTE', 'page 1 text']) expect(everything(one)).not.toContain(word);
    const copy = new MuPdfCore(mupdf);
    expect(copy.loadBytes(one).notes.map((n) => n.contents)).toEqual(['FIRSTNOTE']);
    expect(values(copy)).toEqual(['0 own=OWNVALUE', '0 shared=SHAREDVALUE']);
    // It looks as it did, filled in, and can still be changed.
    expect(copy.renderPagePng(0, 1).png).toEqual(core.renderPagePng(0, 1).png);
    copy.fillField(0, copy.getSummary().fields.find((f) => f.name === 'own')!.index, 'own', 'CHANGED');
    expect(values(copy)[0]).toBe('0 own=CHANGED');
    // The link to the page left behind goes; the one to a website stays.
    expect(copy.getPageStructure(0).links.map((l) => l.href)).toEqual(['https://example.com/']);
  });

  it('joins forms without mixing up their fields, and keeps links leading to the right page', () => {
    const core = filled();
    const other = core.getBytes();
    core.loadBytes(sample);
    core.addFiles([1, 2].map((n) => ({ name: `${n}.pdf`, kind: 'pdf' as const, bytes: other })));
    expect(values(core)).toEqual([
      '3 own=OWNVALUE', '3 shared=SHAREDVALUE', '4 second=SECONDVALUE', '4 shared=SHAREDVALUE',
      '5 own (2)=OWNVALUE', '5 shared (2)=SHAREDVALUE', '6 second (2)=SECONDVALUE', '6 shared (2)=SHAREDVALUE'
    ]);
    const targets = [3, 5].map((p) => core.getPageStructure(p).links.find((l) => l.target)?.target);
    expect(targets.map((t) => t?.pageIndex)).toEqual([4, 6]);
    expect(targets[0]!.y).toBeCloseTo(120, 0);
    const field = core.getSummary().fields.find((f) => f.name === 'shared (2)')!;
    core.fillField(field.pageIndex, field.index, field.name, 'ONLYHERE');
    expect(values(core).filter((v) => v.includes('ONLYHERE'))).toHaveLength(2);
    expect(values(core)).toContain('3 shared=SHAREDVALUE');
  });

  it('duplicates a page with what is on it', () => {
    const core = filled();
    const { summary } = core.duplicatePage(0);
    expect(summary.notes.map((n) => [n.pageIndex, n.contents])).toEqual([[0, 'FIRSTNOTE'], [1, 'FIRSTNOTE'], [2, 'SECONDNOTE']]);
    expect(values(core).filter((v) => v.startsWith('1 '))).toEqual(['1 own (2)=OWNVALUE', '1 shared (2)=SHAREDVALUE']);
  });

  it('takes what was filled in on a page away with the page, but not from a field that is also on another', () => {
    const core = filled();
    const { bytes } = core.deletePages([0]);
    for (const word of ['OWNVALUE', 'FIRSTNOTE']) expect(everything(bytes)).not.toContain(word);
    expect(values(core)).toEqual(['0 second=SECONDVALUE', '0 shared=SHAREDVALUE']);
  });
});
