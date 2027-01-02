import type { Page } from 'tesseract.js';
import { PageTurn, ScanLine } from '../engine/pdf-models';

export interface TextReader {
  /**
   * The words in a picture that was drawn at a scale, as places on the page itself. If it makes sense only on its side
   * or upside down, also how far to turn the page, and the places are those on the page once turned.
   */
  read(png: Uint8Array, scale: number, mayTurn: boolean): Promise<{ lines: ScanLine[]; by: PageTurn['by'] | null }>;
  close(): Promise<unknown>;
}

/** Starts the text recogniser. It and its English data are served with this app, and run on this device. */
export async function startReader(): Promise<TextReader> {
  const { createWorker, OEM } = (await import('tesseract.js')).default;
  const at = (path: string) => new URL(path, document.baseURI).href;
  const worker = await createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: at('ocr/worker.min.js'),
    corePath: at('ocr'),
    langPath: at('ocr'),
    workerBlobURL: false,
    cacheMethod: 'none'
  });
  return {
    read: async (png, scale, mayTurn) => {
      const picture = new Blob([new Uint8Array(png)], { type: 'image/png' });
      const blocksOf = async (image: Blob) => (await worker.recognize(image, {}, { blocks: true, text: false })).data.blocks;
      const upright = await blocksOf(picture);
      const sure = sureOf(upright);
      if (mayTurn && sure.letters < 0.6 * sure.of) {
        // Mostly guesses. Tried the other ways at half the size, which is enough to tell.
        let best: PageTurn['by'] | null = null;
        let most = Math.max(20, 2 * sure.letters);
        for (const by of [90, -90, 180] as const) {
          const found = sureOf(await blocksOf(await turnedPicture(picture, by, 0.5)));
          if (found.letters > most && found.letters >= 0.6 * found.of) [best, most] = [by, found.letters];
        }
        if (best) return { lines: linesOf(await blocksOf(await turnedPicture(picture, best, 1)), scale), by: best };
      }
      return { lines: linesOf(upright, scale), by: null };
    },
    close: () => worker.terminate()
  };
}

/** How many letters were read, and how many of them in words the recogniser is sure of. */
export function sureOf(blocks: Page['blocks']): { letters: number; of: number } {
  const words = (blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).flatMap((l) => l.words);
  const count = (list: typeof words) => list.reduce((sum, w) => sum + w.text.length, 0);
  return { letters: count(words.filter((w) => w.confidence >= 70)), of: count(words) };
}

async function turnedPicture(picture: Blob, by: PageTurn['by'], scale: number): Promise<Blob> {
  const image = await createImageBitmap(picture);
  const [w, h] = [Math.round(image.width * scale), Math.round(image.height * scale)];
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = by === 180 ? [w, h] : [h, w];
  const ctx = canvas.getContext('2d')!;
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((by * Math.PI) / 180);
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  image.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('That page could not be turned to be read.'))), 'image/png')
  );
}

export function linesOf(blocks: Page['blocks'], scale: number): ScanLine[] {
  const lines = (blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines);
  return lines.flatMap((line) => {
    const words = line.words
      .map((word) => ({
        letters: word.symbols
          .map(({ text, bbox }) => ({ ch: text, x0: bbox.x0 / scale, x1: bbox.x1 / scale }))
          .filter((l) => l.ch.trim())
          // Two letters read as one mark, such as a ligature, share its width.
          .flatMap(({ ch, x0, x1 }) => {
            const parts = [...ch];
            const each = (x1 - x0) / parts.length;
            return parts.map((part, i) => ({ ch: part, x0: x0 + i * each, x1: x0 + (i + 1) * each }));
          })
      }))
      .filter((w) => w.letters.length > 0);
    if (words.length === 0) return [];
    const { x0, y0, x1, y1 } = line.baseline;
    return [
      { top: line.bbox.y0 / scale, bottom: line.bbox.y1 / scale, baseline: [x0 / scale, y0 / scale, x1 / scale, y1 / scale], words }
    ];
  });
}
