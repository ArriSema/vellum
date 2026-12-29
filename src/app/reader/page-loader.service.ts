import { Injectable, inject } from '@angular/core';
import { PdfStudioService } from '../engine/pdf-worker.service';

interface Job {
  command: unknown;
  urgent: boolean;
  done: (result: unknown) => void;
}

/**
 * Draws and reads pages one at a time. What has been asked for but scrolled past is dropped, so a quick scroll through
 * a long document never leaves a queue behind it, and the engine is always free for a change after one page.
 */
@Injectable({ providedIn: 'root' })
export class PageLoader {
  private readonly studio = inject(PdfStudioService);
  private waiting: Job[] = [];
  private running = false;

  /** Asks the engine for something; `done` gets null if it failed. Returns how to drop the request. */
  load<T>(command: unknown, urgent: boolean, done: (result: T | null) => void): () => void {
    const job: Job = { command, urgent, done: done as (result: unknown) => void };
    this.waiting.push(job);
    void this.run();
    return () => {
      this.waiting = this.waiting.filter((x) => x !== job);
      job.done = () => undefined;
    };
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    while (this.waiting.length > 0) {
      const next = Math.max(0, this.waiting.findIndex((job) => job.urgent));
      const [job] = this.waiting.splice(next, 1);
      let result: unknown = null;
      try {
        result = await this.studio.callWorker(job.command);
      } catch (err) {
        // The page may have been deleted meanwhile, and what asked for it has gone or is about to ask again.
        console.warn('Could not draw or read a page:', err);
      }
      job.done(result);
    }
    this.running = false;
  }
}
