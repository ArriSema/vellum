import type { MuPdfModule } from './mupdf-core';

interface HeifImage {
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  display(into: { data: Uint8ClampedArray; width: number; height: number }, done: (drawn: unknown) => void): void;
  free(): void;
}
interface Heif {
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] };
}

let heif: Promise<Heif> | null = null;

/** Turns an iPhone's HEIC photo into a JPEG. The decoder is a file of its own, fetched only when first needed. */
export async function heicToJpeg(mupdf: MuPdfModule, bytes: Uint8Array): Promise<Uint8Array> {
  heif ??= (async () => {
    const url = new URL('/heif/libheif-bundle.mjs', self.location.origin).href;
    const mod = await (new Function('u', 'return import(u)')(url) as Promise<{ default: () => Heif | Promise<Heif> }>);
    return mod.default();
  })();
  let lib: Heif;
  try {
    lib = await heif;
  } catch {
    heif = null;
    throw new Error('What reads HEIC photos could not be loaded. It needs a connection the first time.');
  }
  const images = new lib.HeifDecoder().decode(bytes);
  const image = images.find((i) => i.is_primary()) ?? images[0];
  if (!image) throw new Error('This HEIC photo could not be read.');
  const [width, height] = [image.get_width(), image.get_height()];
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  const drawn = await new Promise((done) => image.display({ data, width, height }, done));
  images.forEach((i) => i.free());
  if (!drawn) throw new Error('This HEIC photo could not be read.');
  const pixmap = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, width, height], false);
  const pixels = pixmap.getPixels();
  for (let from = 0, to = 0; from < data.length; from += 4) {
    pixels[to++] = data[from];
    pixels[to++] = data[from + 1];
    pixels[to++] = data[from + 2];
  }
  const jpeg = new Uint8Array(pixmap.asJPEG(93));
  pixmap.destroy();
  return jpeg;
}
