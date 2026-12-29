import type { Page } from 'tesseract.js';
import { ScanLine } from '../engine/pdf-models';

export interface TextReader {
  /** The words in a picture that was drawn at a scale, as places on the page itself. */
  read(png: Uint8Array, scale: number): Promise<ScanLine[]>;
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
    read: async (png, scale) => {
      const { data } = await worker.recognize(new Blob([new Uint8Array(png)], { type: 'image/png' }), {}, { blocks: true, text: false });
      return linesOf(data.blocks, scale);
    },
    close: () => worker.terminate()
  };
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
