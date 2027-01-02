export interface SideEngine {
  ask<T>(command: unknown, progress?: (part: number) => void): Promise<T>;
  /** Stops at once, whatever it is in the middle of. */
  stop(): void;
}

/** An engine apart from the one the document is open in, which can still be read meanwhile. Its memory is given back after. */
export function startSideEngine(): SideEngine {
  const worker = new Worker(new URL('./pdf.worker', import.meta.url), { type: 'module' });
  let last = 0;
  let over = false;
  let giveUp: (() => void) | null = null;
  return {
    ask: <T>(command: unknown, progress: (part: number) => void = () => undefined) =>
      new Promise<T>((resolve, reject) => {
        giveUp = () => reject(new Error('Stopped.'));
        if (over) return giveUp();
        const id = ++last;
        worker.onmessage = ({ data }: MessageEvent<{ id: number; progress?: number; ok?: boolean; result?: T; error?: string; code?: string }>) => {
          if (data.id !== id) return;
          if (data.progress !== undefined) progress(data.progress);
          else if (data.ok) resolve(data.result as T);
          else reject(Object.assign(new Error(data.error || 'This file could not be worked on.'), { code: data.code }));
        };
        worker.onerror = () => reject(new Error('This file could not be worked on.'));
        worker.postMessage({ id, command });
      }),
    stop: () => {
      worker.terminate();
      over = true;
      giveUp?.();
    }
  };
}
