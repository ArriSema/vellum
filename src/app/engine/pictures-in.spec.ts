import * as mupdf from 'mupdf';
import { describe, expect, it } from 'vitest';
import { MuPdfCore } from './mupdf-core';
import { freshNames } from './zip';

/** Left half red, right half blue, and see-through at the bottom if asked. */
function drawn(w: number, h: number, alpha = false): mupdf.Pixmap {
  const pix = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], alpha);
  const px = pix.getPixels();
  const n = pix.getNumberOfComponents() + (alpha && pix.getNumberOfComponents() === 3 ? 1 : 0);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const clear = alpha && y >= h / 2;
    const at = y * pix.getStride() + x * n;
    px[at] = clear ? 0 : x < w / 2 ? 255 : 0;
    px[at + 1] = 0;
    px[at + 2] = clear ? 0 : x < w / 2 ? 0 : 255;
    if (alpha) px[at + 3] = clear ? 0 : 255;
  }
  return pix;
}

function core(): { core: MuPdfCore; jpeg: Uint8Array } {
  const doc = new mupdf.PDFDocument();
  const jpeg = new Uint8Array(drawn(64, 32).asJPEG(90));
  const photo = doc.addImage(new mupdf.Image(jpeg));
  const hex = [...jpeg].map((b) => b.toString(16).padStart(2, '0')).join('') + '>';
  const wrapped = doc.addRawStream(hex, { Type: 'XObject', Subtype: 'Image', Width: 64, Height: 32, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: [doc.newName('ASCIIHexDecode'), doc.newName('DCTDecode')] });
  const clear = doc.addImage(new mupdf.Image(drawn(40, 20, true)));
  const dot = doc.addImage(new mupdf.Image(drawn(2, 2)));
  const stencil = doc.addStream(new Uint8Array(16 * 2).fill(0x0f), { Type: 'XObject', Subtype: 'Image', ImageMask: true, BitsPerComponent: 1, Width: 16, Height: 16 });
  const form = doc.addStream('q 50 0 0 50 0 0 cm /In Do Q', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 50, 50], Resources: { XObject: { In: clear } } });
  // All of them listed for each page, though it shows only some.
  const all = { A: photo, D: dot, F: form, S: stencil, W: wrapped };
  const page = (things: Record<string, mupdf.PDFObject>) =>
    doc.insertPage(-1, doc.addPage([0, 0, 200, 200], 0, { XObject: all }, Object.keys(things).map((k) => `q 50 0 0 50 0 0 cm /${k} Do Q`).join(' ')));
  page({ A: photo, D: dot });
  page({ A: photo, F: form, S: stencil });
  page({ W: wrapped });
  const made = new MuPdfCore(mupdf);
  made.loadBytes(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
  return { core: made, jpeg };
}

describe('taking images out', () => {
  it('finds each once, those inside drawings too, and leaves dots out', () => {
    expect(core().core.listPictures().map((p) => [p.pages, p.width, p.height])).toEqual([[[0, 1], 64, 32], [[1], 40, 20], [[1], 16, 16], [[2], 64, 32]]);
  });

  it('gives a JPEG as it was put in, and the others as they look, see-through parts and all', () => {
    const { core: made, jpeg } = core();
    const [photo, clear, stencil, wrapped] = made.listPictures().map((p) => made.takePicture(p.ref));
    expect(photo.format).toBe('jpg');
    expect(Buffer.from(photo.bytes).equals(Buffer.from(jpeg))).toBe(true);
    expect(Buffer.from(wrapped.bytes).equals(Buffer.from(jpeg))).toBe(true);
    expect([clear.format, stencil.format]).toEqual(['png', 'png']);

    // Laid on green, to see through.
    const on = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 40, 20], false);
    const px = on.getPixels();
    px.fill(0);
    for (let i = 0; i < 800; i++) px[i * 3 + 1] = 255;
    const device = new mupdf.DrawDevice(mupdf.Matrix.identity, on);
    device.fillImage(new mupdf.Image(clear.bytes), [40, 0, 0, 20, 0, 0], 1);
    device.close();
    const at = (x: number, y: number) => [...on.getPixels().slice(y * on.getStride() + x * 3, y * on.getStride() + x * 3 + 3)];
    expect([at(5, 3), at(35, 3), at(5, 17)]).toEqual([[255, 0, 0], [0, 0, 255], [0, 255, 0]]);

    const mask = new mupdf.Image(stencil.bytes).toPixmap();
    const dark = [2, 6, 10, 14].map((x) => mask.getPixels()[x * mask.getNumberOfComponents()] < 128);
    // Four dots painted, four not, as the file says it.
    expect(dark).toEqual([true, false, true, false]);
  });
});

describe('names in a ZIP', () => {
  it('are never given twice', () => {
    const name = freshNames();
    expect(['a.pdf', 'A.pdf', 'a.pdf', 'b', 'b', 'x/y.jpg', 'x/y.jpg'].map(name)).toEqual(['a.pdf', 'A 2.pdf', 'a 3.pdf', 'b', 'b 2', 'x/y.jpg', 'x/y 2.jpg']);
  });
});
