export interface Ink {
  image: Uint8Array;
  url: string;
  ratio: number;
}

/** The biggest a signature is kept, in pixels: sharp in print, and light in the file. */
const MAX_SIDE = 1200;

/** The drawn part of a canvas, without the empty room around it, as a PNG. Null if there is nothing on it. */
export async function trimmed(canvas: HTMLCanvasElement): Promise<Ink | null> {
  const { width, height } = canvas;
  const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
  let [x0, y0, x1, y1] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] < 12) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  if (x1 < x0) return null;
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d')!.drawImage(canvas, -x0, -y0);
  const blob = await new Promise<Blob | null>((done) => out.toBlob(done, 'image/png'));
  if (!blob) return null;
  return { image: new Uint8Array(await blob.arrayBuffer()), url: out.toDataURL('image/png'), ratio: out.width / out.height };
}

/** A picture on a canvas of its own, drawn afresh, so that nothing a photo says of where it was taken comes with it. */
export async function pictureOf(file: File, clearPaper: boolean): Promise<HTMLCanvasElement> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const pen = canvas.getContext('2d', { willReadFrequently: true })!;
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  if (clearPaper) {
    const image = pen.getImageData(0, 0, canvas.width, canvas.height);
    takeOutPaper(image.data);
    pen.putImageData(image, 0, 0);
  }
  return canvas;
}

/** Makes what is as light as the paper see-through, and what is between paper and ink partly so. */
export function takeOutPaper(rgba: Uint8ClampedArray): void {
  const light = (i: number) => 0.3 * rgba[i] + 0.59 * rgba[i + 1] + 0.11 * rgba[i + 2];
  const counts = new Array<number>(256).fill(0);
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3] > 127) counts[Math.round(light(i))]++;
  // Most of such a picture is paper, so its middle shade is the paper's, however dim the photo.
  const total = counts.reduce((a, b) => a + b, 0);
  let paper = 0;
  for (let seen = 0; paper < 255 && (seen += counts[paper]) < total / 2; ) paper++;
  const [clear, solid] = [paper * 0.82, paper * 0.5];
  for (let i = 0; i < rgba.length; i += 4) {
    const cover = Math.max(0, Math.min(1, (clear - light(i)) / Math.max(1, clear - solid)));
    rgba[i + 3] = Math.round(rgba[i + 3] * cover);
  }
}
