import { SmallerLevel } from './pdf-models';

export interface Shrinker {
  run(bytes: Uint8Array, level: SmallerLevel, progress: (part: number) => void): Promise<Uint8Array>;
  /** Stops at once, whatever it is in the middle of. */
  stop(): void;
}

/** An engine of its own, so that the document can still be read meanwhile, and its memory is given back after. */
export function startShrinker(): Shrinker {
  const worker = new Worker(new URL('./pdf.worker', import.meta.url), { type: 'module' });
  let id = 0;
  return {
    run: (bytes, level, progress) =>
      new Promise((resolve, reject) => {
        const mine = ++id;
        worker.onmessage = ({ data }: MessageEvent<{ id: number; progress?: number; ok?: boolean; result?: Uint8Array; error?: string }>) => {
          if (data.id !== mine) return;
          if (data.progress !== undefined) progress(data.progress);
          else if (data.ok) resolve(data.result!);
          else reject(new Error(data.error || 'This PDF could not be made smaller.'));
        };
        worker.onerror = () => reject(new Error('This PDF could not be made smaller.'));
        worker.postMessage({ id: mine, command: { type: 'compress', bytes, level } });
      }),
    stop: () => worker.terminate()
  };
}
