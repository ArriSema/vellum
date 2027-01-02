import type * as MuPdfNamespace from 'mupdf';
import { isJpeg } from './jpeg';
import { PictureIn } from './pdf-models';
import { entry, listOf } from './pdf-objects';

type Doc = MuPdfNamespace.PDFDocument;
type Obj = MuPdfNamespace.PDFObject;

/** Smaller than this each way is a dot, a rule or a spacer. */
const LEAST = 8;

/** The names a drawing calls its parts by, as it uses them. Null if it cannot be read. */
function called(content: Obj): Set<string> | null {
  try {
    const streams = content.isArray() ? listOf(content) : [content];
    const text = streams.map((s) => s.readStream().asString()).join(' ');
    return new Set([...text.matchAll(/\/([^\s/<>[\](){}%]+)\s+Do\b/g)].map(([, name]) => name.replace(/#([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))));
  } catch {
    return null;
  }
}

/** The pictures that pages are made with, each once, and the pages that show it. */
export function picturesIn(doc: Doc): PictureIn[] {
  const found = new Map<number, PictureIn>();

  const look = (content: Obj, resources: Obj, pageIndex: number, seen: Set<number>, depth: number): void => {
    if (depth > 12 || !resources.isDictionary()) return;
    const inside: Obj[] = [];
    const things = resources.get('XObject');
    if (things.isDictionary()) {
      // Many files give every page one list of all the pictures there are.
      const used = called(content);
      things.forEach((thing, name) => {
        if (!used || used.has(String(name))) inside.push(thing);
      });
    }
    const patterns = resources.get('Pattern');
    if (patterns.isDictionary()) patterns.forEach((pattern) => inside.push(pattern));

    for (const thing of inside) {
      if (!thing.isIndirect() || seen.has(thing.asIndirect()) || !thing.isStream()) continue;
      const ref = thing.asIndirect();
      seen.add(ref);
      const kind = thing.get('Subtype');
      if (kind.isName() && kind.asName() === 'Image') {
        const [width, height] = [thing.get('Width').asNumber(), thing.get('Height').asNumber()];
        if (width < LEAST || height < LEAST) continue;
        const known = found.get(ref);
        if (known) known.pages.push(pageIndex);
        else found.set(ref, { ref, pages: [pageIndex], width, height });
      } else {
        // A drawing used as one thing, which can hold pictures of its own.
        look(thing, thing.get('Resources'), pageIndex, seen, depth + 1);
      }
    }
  };

  for (let p = 0; p < doc.countPages(); p++) {
    const page = doc.findPage(p);
    const seen = new Set<number>();
    look(page.get('Contents'), page.getInheritable('Resources'), p, seen, 0);
    // Stamps and signatures are drawn the same way.
    for (const note of listOf(page.get('Annots'))) {
      const drawn = entry(note, 'AP', 'N');
      if (drawn.isStream()) look(drawn, drawn.get('Resources'), p, seen, 1);
    }
  }
  return [...found.values()];
}

/** The JPEG a picture is kept as, if it is. Some programs pack it a second time, which has to come off. */
function jpegOf(mupdf: typeof MuPdfNamespace, obj: Obj): Uint8Array | null {
  const filter = obj.get('Filter');
  const filters = (filter.isArray() ? listOf(filter) : [filter]).map((f) => (f.isName() ? f.asName() : ''));
  if (filters.pop() !== 'DCTDecode') return null;
  const raw = obj.readRawStream();
  let bytes = new Uint8Array(raw.asUint8Array());
  if (filters.length > 0) {
    if (!obj.get('DecodeParms').isNull()) return null;
    // In a document of its own, so that the one open is not written to.
    const aside = new mupdf.PDFDocument();
    bytes = new Uint8Array(aside.addRawStream(bytes, { Filter: filters.map((f) => aside.newName(f)) }).readStream().asUint8Array());
    aside.destroy();
  }
  return isJpeg(bytes) ? bytes : null;
}

/** One of them as a file: a JPEG just as it was put in, where other programs can show it, and otherwise a PNG. */
export function pictureOut(mupdf: typeof MuPdfNamespace, doc: Doc, ref: number): { bytes: Uint8Array; format: 'jpg' | 'png' } {
  const obj = doc.newIndirect(ref);
  const image = doc.loadImage(obj);
  const colours = image.getColorSpace();
  const stencil = obj.get('ImageMask').toString() === 'true';
  const plain = ['SMask', 'Mask', 'Decode'].every((key) => obj.get(key).isNull());
  if (plain && colours && (colours.isRGB() || colours.isGray())) {
    const bytes = jpegOf(mupdf, obj);
    if (bytes) return { bytes, format: 'jpg' };
  }

  const [w, h] = [image.getWidth(), image.getHeight()];
  const mask = image.getMask();
  const seeThrough = !!mask;
  const canvas = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, w, h], seeThrough);
  if (seeThrough) canvas.clear();
  else canvas.clear(255);
  const device = new mupdf.DrawDevice(mupdf.Matrix.identity, canvas);
  // A stencil has no colours of its own: what it lets through is drawn in black.
  if (stencil) device.fillImageMask(image, [w, 0, 0, h, 0, 0], mupdf.ColorSpace.DeviceGray, [0], 1);
  else {
    // Drawing a picture takes no notice of what hides parts of it: that has to be laid down first.
    if (mask) device.clipImageMask(mask, [w, 0, 0, h, 0, 0]);
    device.fillImage(image, [w, 0, 0, h, 0, 0], 1);
    if (mask) device.popClip();
  }
  device.close();
  const bytes = new Uint8Array(canvas.asPNG());
  canvas.destroy();
  return { bytes, format: 'png' };
}
