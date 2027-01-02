import type { SourceFile } from './pdf-models';

export const ACCEPTED = 'application/pdf,.pdf,image/*,.heic,.heif';

const text = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** What a file is, by how it starts: names and types are not to be relied on. Null for what Vellum does not take. */
export function kindOf(b: Uint8Array): 'pdf' | 'picture' | 'heic' | 'other-picture' | null {
  if (text(b, 0, 1024).includes('%PDF-')) return 'pdf';
  if ((b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || text(b, 1, 4) === 'PNG') return 'picture';
  if (text(b, 4, 8) === 'ftyp') {
    const brands = text(b, 8, 40);
    if (brands.includes('avif')) return 'other-picture';
    if (/hei[cxms]|hev[cx]|mif1|msf1/.test(brands)) return 'heic';
    return null;
  }
  if (text(b, 0, 4) === 'GIF8' || text(b, 0, 2) === 'BM' || (text(b, 0, 4) === 'RIFF' && text(b, 8, 12) === 'WEBP')) return 'other-picture';
  return null;
}

/** In the order of their names, with 10 after 9. Which order a browser hands several files over in is its own affair. */
export function inOrder(files: File[]): File[] {
  return [...files].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
}

/** Gets a file ready for the engine, which reads PDF, JPEG and PNG. */
export async function sourceOf(file: File, readHeic: (bytes: Uint8Array) => Promise<Uint8Array>): Promise<SourceFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = kindOf(bytes);
  if (kind === 'pdf' || kind === 'picture') return { name: file.name, kind, bytes };
  if (!kind) throw new Error(`${file.name} is not a PDF or a picture that Vellum can read.`);
  // Safari can read a HEIC itself.
  const drawn = await redrawn(new Blob([bytes], { type: file.type })).catch(() => null);
  if (drawn) return { name: file.name, kind: 'picture', bytes: drawn };
  if (kind === 'other-picture') throw new Error(`${file.name} could not be read as a picture.`);
  return { name: file.name, kind: 'picture', bytes: await readHeic(bytes) };
}

/** Draws a picture that the browser can read again, the right way up. Only a PNG can have see-through parts. */
export async function redrawn(picture: Blob, format: 'jpg' | 'png' = 'jpg'): Promise<Uint8Array> {
  const image = await createImageBitmap(picture);
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [image.width, image.height];
  const pen = canvas.getContext('2d')!;
  if (format === 'jpg') {
    pen.fillStyle = '#FFFFFF';
    pen.fillRect(0, 0, canvas.width, canvas.height);
  }
  pen.drawImage(image, 0, 0);
  image.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, format === 'jpg' ? 'image/jpeg' : 'image/png', 0.93));
  if (!blob) throw new Error('This picture is too large.');
  return new Uint8Array(await blob.arrayBuffer());
}
