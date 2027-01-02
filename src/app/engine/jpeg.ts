/** A JPEG with nothing in it but the picture, and which way up that is to be shown (1 to 8, as cameras record it). */
export interface PlainJpeg {
  bytes: Uint8Array;
  orientation: number;
}

export const isJpeg = (b: Uint8Array): boolean => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

/**
 * Takes out what a camera or phone adds to a photo: where and when it was taken and with what, a small copy of it, and
 * anything after its end, where phones keep a moving version with sound. The picture itself is not touched.
 */
export function plainJpeg(b: Uint8Array): PlainJpeg {
  const kept: Uint8Array[] = [b.subarray(0, 2)];
  let orientation = 1;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) throw new Error('This JPEG is damaged.');
    const marker = b[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) break;
    const end = at + 2 + ((b[at + 2] << 8) | b[at + 3]);
    const part = b.subarray(at, end);
    const named = (name: string) => [...name].every((c, i) => part[4 + i] === c.charCodeAt(0));
    if (marker === 0xe1 && named('Exif\0\0')) orientation = orientationIn(part.subarray(10)) ?? orientation;
    // Of the extras, only those that say how its colours are to be read.
    const extra = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    if (!extra || marker === 0xe0 || marker === 0xee || (marker === 0xe2 && named('ICC_PROFILE\0'))) kept.push(part);
    at = end;
    if (marker === 0xda) {
      // The picture's own data, up to the next marker that is not part of it.
      const start = at;
      while (at < b.length && !(b[at] === 0xff && b[at + 1] !== 0 && b[at + 1] !== 0xff && !(b[at + 1] >= 0xd0 && b[at + 1] <= 0xd7))) at++;
      kept.push(b.subarray(start, at));
    }
  }
  kept.push(new Uint8Array([0xff, 0xd9]));
  const bytes = new Uint8Array(kept.reduce((n, k) => n + k.length, 0));
  let to = 0;
  for (const k of kept) {
    bytes.set(k, to);
    to += k.length;
  }
  return { bytes, orientation };
}

function orientationIn(tiff: Uint8Array): number | null {
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  try {
    const little = view.getUint16(0) === 0x4949;
    const list = view.getUint32(4, little);
    for (let i = 0; i < view.getUint16(list, little); i++) {
      const entry = list + 2 + i * 12;
      if (view.getUint16(entry, little) !== 0x0112) continue;
      const value = view.getUint16(entry + 8, little);
      return value >= 1 && value <= 8 ? value : null;
    }
  } catch {
    // Damaged: shown as it lies.
  }
  return null;
}

/** The matrix that draws a picture the right way up over a page of a width and height. */
export function uprightMatrix(orientation: number, w: number, h: number): number[] {
  switch (orientation) {
    case 2:
      return [-w, 0, 0, h, w, 0];
    case 3:
      return [-w, 0, 0, -h, w, h];
    case 4:
      return [w, 0, 0, -h, 0, h];
    case 5:
      return [0, -h, -w, 0, w, h];
    case 6:
      return [0, -h, w, 0, 0, h];
    case 7:
      return [0, h, w, 0, 0, 0];
    case 8:
      return [0, h, -w, 0, w, 0];
    default:
      return [w, 0, 0, h, 0, 0];
  }
}
