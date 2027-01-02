import type * as MuPdfNamespace from 'mupdf';
import type { SmallerLevel } from './pdf-models';

/** Dots to the inch that pictures are brought down to, as they lie on the page, and how closely they are then kept. */
const LEVELS: Record<SmallerLevel, { dpi: number; quality: number }> = {
  good: { dpi: 170, quality: 78 },
  least: { dpi: 100, quality: 55 }
};

/**
 * Makes a smaller version of a PDF, mostly by way of its pictures: each is brought down to the detail that shows at the
 * size it has on the page, and kept as a JPEG, if that saves enough to be worth it. Text and drawings are not touched.
 */
export function compressed(
  mupdf: typeof MuPdfNamespace,
  bytes: Uint8Array,
  level: SmallerLevel,
  progress: (done: number, of: number) => void = () => undefined
): Uint8Array {
  const { dpi, quality } = LEVELS[level];
  const doc: MuPdfNamespace.PDFDocument = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()!;
  const pageCount = doc.countPages();
  const shown = sizesShown(mupdf, doc);

  const count = doc.countObjects();
  for (let n = 1; n < count; n++) {
    if (n % 20 === 0) progress(n, count);
    const ref = doc.newIndirect(n);
    try {
      shrink(mupdf, doc, ref, shown, dpi, quality);
    } catch {
      // One that cannot be read is left as it is.
    }
  }
  for (let p = 0; p < pageCount; p++) {
    // Small copies of pages, and what the program that made the PDF left for itself.
    const page = (doc.loadPage(p) as MuPdfNamespace.PDFPage).getObject();
    page.delete('Thumb');
    page.delete('PieceInfo');
  }

  const out = new Uint8Array(doc.saveToBuffer('garbage=4,clean,compress,objstms').asUint8Array());
  if (mupdf.Document.openDocument(out, 'application/pdf').countPages() !== pageCount) throw new Error('The smaller copy did not come out whole.');
  // Never one that is larger.
  return out.length < bytes.length ? out : bytes;
}

/** The largest each picture is shown, in points, by its size in pixels: those of the same size are taken together. */
function sizesShown(mupdf: typeof MuPdfNamespace, doc: MuPdfNamespace.PDFDocument): Map<string, [number, number]> {
  const shown = new Map<string, [number, number]>();
  const device = new mupdf.Device({
    fillImage: (image, ctm) => {
      const key = `${image.getWidth()}x${image.getHeight()}`;
      const [w, h] = shown.get(key) ?? [0, 0];
      shown.set(key, [Math.max(w, Math.hypot(ctm[0], ctm[1])), Math.max(h, Math.hypot(ctm[2], ctm[3]))]);
    }
  });
  for (let p = 0; p < doc.countPages(); p++) doc.loadPage(p).run(device, mupdf.Matrix.identity);
  device.close();
  return shown;
}

function shrink(
  mupdf: typeof MuPdfNamespace,
  doc: MuPdfNamespace.PDFDocument,
  ref: MuPdfNamespace.PDFObject,
  shown: Map<string, [number, number]>,
  dpi: number,
  quality: number
): void {
  if (!ref.isStream()) return;
  const name = (key: string) => {
    const value = ref.get(key);
    return value.isName() ? value.asName() : '';
  };
  if (name('Subtype') !== 'Image') return;
  const has = (key: string) => !ref.get(key).isNull();
  // Stencils, and pictures whose see-through parts or colours are told by exact values, which a JPEG would blur.
  if (has('Mask') || has('Decode') || has('SMaskInData') || has('Matte') || ref.get('ImageMask').toString() === 'true') return;

  const image = doc.loadImage(ref);
  // Black and white is already kept in less than a JPEG would take.
  if (image.getBitsPerComponent() === 1) return;
  const colours = image.getColorSpace();
  const parts = colours?.getNumberOfComponents() ?? 0;
  const indexed = colours?.isIndexed() ?? false;
  // Inks are left alone: to change them to screen colours would show in print.
  if (!colours || (!indexed && parts !== 1 && parts !== 3) || (parts === 1 && !indexed && !colours.isGray())) return;

  const [w, h] = [image.getWidth(), image.getHeight()];
  const [across, down] = shown.get(`${w}x${h}`) ?? [Infinity, Infinity];
  const wanted = Math.max((across / 72) * dpi / w, (down / 72) * dpi / h);
  const scale = wanted < 0.8 ? wanted : 1;
  const [nw, nh] = [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];

  const space = parts === 1 && !indexed ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;
  const canvas = new mupdf.Pixmap(space, [0, 0, nw, nh], false);
  canvas.clear(255);
  // Without its mask, which stays in the file and would otherwise be used twice.
  const whole = image.getMask() ? image.toPixmap() : null;
  const plain = whole ? new mupdf.Image(whole) : image;
  const device = new mupdf.DrawDevice(mupdf.Matrix.identity, canvas);
  device.fillImage(plain, [nw, 0, 0, nh, 0, 0], 1);
  device.close();
  const jpeg = new Uint8Array(canvas.asJPEG(quality));
  canvas.destroy();
  whole?.destroy();

  const before = ref.readRawStream().asUint8Array().length;
  const lossy = ['DCTDecode', 'JPXDecode'].some((f) => ref.get('Filter').toString().includes(f));
  // Each time through a JPEG costs a little, and flat drawings cost the most: only for a good saving.
  if (jpeg.length > before * (scale < 1 ? 0.9 : lossy ? 0.75 : 0.5)) return;

  ref.writeRawStream(jpeg);
  ref.put('Filter', doc.newName('DCTDecode'));
  ref.put('ColorSpace', doc.newName(space === mupdf.ColorSpace.DeviceGray ? 'DeviceGray' : 'DeviceRGB'));
  ref.put('Width', doc.newInteger(nw));
  ref.put('Height', doc.newInteger(nh));
  ref.put('BitsPerComponent', doc.newInteger(8));
  ref.delete('DecodeParms');
}
