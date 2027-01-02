import { Injectable, effect, inject, signal } from '@angular/core';
import { ToastService } from '../ui/toast.service';
import { Draft, PdfStudioService } from './pdf-worker.service';

const KEEP_FOR = 7 * 24 * 60 * 60 * 1000;
const SETTING = 'vellum.keepWork';
const LOCK = 'vellum-work-';

export interface KeptWork {
  id: string;
  filename: string;
  savedAt: number;
}

type Stored = KeptWork & Omit<Draft, 'bytes'>;

/**
 * Keeps a copy of work that has not been saved, in this browser's own storage, in case the window or the device stops.
 * Each open file has a copy of its own, which goes as soon as the work is saved, exported or closed. The copy is of the document as it stands, so with a redaction
 * only staged it still has what is to be removed: that is why there is a switch to turn this off.
 */
@Injectable({ providedIn: 'root' })
export class RecoveryService {
  private readonly studio = inject(PdfStudioService);
  private readonly toast = inject(ToastService);

  /** Work left by a window that is no longer open. */
  readonly left = signal<KeptWork[]>([]);
  readonly on = signal(localStorage.getItem(SETTING) !== 'off');

  private readonly id = crypto.randomUUID();
  private db: Promise<IDBDatabase> | null = null;
  /** What is kept of each open file. */
  private readonly stored = new Map<string, Draft>();
  private timer = 0;
  private writing: Promise<void> = Promise.resolve();
  private warned = false;

  constructor() {
    if (typeof indexedDB === 'undefined') return;
    // Held for as long as this window is open, so that others can tell its work from work that was left.
    void navigator.locks?.request(LOCK + this.id, () => new Promise(() => undefined));
    void this.look();
    effect(() => {
      const waiting = [...this.studio.drafts()].some(([id, draft]) => this.stored.get(id) !== draft);
      const on = this.on();
      window.clearTimeout(this.timer);
      // Soon, but not at every key. What is saved or closed goes at once.
      if (waiting && on) this.timer = window.setTimeout(() => void this.flush(), 700);
      else void this.flush();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.flush();
    });
  }

  setOn(on: boolean): void {
    this.on.set(on);
    localStorage.setItem(SETTING, on ? 'on' : 'off');
  }

  async resume(id: string): Promise<void> {
    try {
      const [work, bytes] = await this.run('readonly', (s) => [s.get(`work:${id}`), s.get(`bytes:${id}`)]);
      if (!work || !bytes) throw new Error();
      if (!(await this.studio.resume({ ...(work as Stored), bytes: bytes as Uint8Array }))) return;
      // The old copy goes only once this window has one of its own.
      await this.flush();
      if (this.stored.has(this.studio.activeId() ?? '') || !this.on()) await this.remove(id);
    } catch {
      this.toast.show('That work could not be opened.', 'danger');
      await this.look();
    }
  }

  async discard(id: string): Promise<void> {
    await this.remove(id).catch(() => this.toast.show('That copy could not be deleted.', 'danger'));
  }

  private async remove(id: string): Promise<void> {
    await this.run('readwrite', (s) => [s.delete(`work:${id}`), s.delete(`bytes:${id}`)]);
    this.left.update((list) => list.filter((w) => w.id !== id));
  }

  /** Finds what other windows left behind, and clears out what is too old. */
  private async look(): Promise<void> {
    try {
      const [all] = await this.run('readonly', (s) => [s.getAll(IDBKeyRange.bound('work:', 'work;'))]);
      const locks = await navigator.locks?.query();
      const open = new Set(locks?.held?.map((l) => l.name));
      const left = (all as Stored[]).filter((w) => {
        const [window] = w.id.split('.');
        return window !== this.id && !open.has(LOCK + window);
      });
      const old = left.filter((w) => Date.now() - w.savedAt > KEEP_FOR);
      for (const { id } of old) await this.remove(id);
      this.left.set(left.filter((w) => !old.includes(w)).sort((a, b) => b.savedAt - a.savedAt));
    } catch {
      this.left.set([]);
    }
  }

  /** Makes the copy match the work, one write at a time. */
  private flush(): Promise<void> {
    window.clearTimeout(this.timer);
    this.writing = this.writing.then(async () => {
      const drafts: ReadonlyMap<string, Draft> = this.on() ? this.studio.drafts() : new Map();
      try {
        for (const [file, draft] of drafts) {
          const before = this.stored.get(file);
          if (before === draft) continue;
          const id = `${this.id}.${file}`;
          const { bytes, ...rest } = draft;
          const work: Stored = { ...rest, id, savedAt: Date.now() };
          // Together, so that marks are never kept with a version of the document they were not made on.
          await this.run('readwrite', (s) => [s.put(work, `work:${id}`), ...(before?.bytes === bytes ? [] : [s.put(bytes, `bytes:${id}`)])]);
          this.stored.set(file, draft);
        }
        for (const file of [...this.stored.keys()]) {
          if (drafts.has(file)) continue;
          await this.remove(`${this.id}.${file}`);
          this.stored.delete(file);
        }
      } catch {
        if (this.warned) return;
        this.warned = true;
        this.toast.show('No copy of this work could be kept on this device. Save or export it before closing the window.', 'info', 7000);
      }
    });
    return this.writing;
  }

  private async run(mode: IDBTransactionMode, ask: (store: IDBObjectStore) => IDBRequest[]): Promise<unknown[]> {
    this.db ??= new Promise((resolve, reject) => {
      const opening = indexedDB.open('vellum', 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore('unsaved');
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error);
    });
    const db = await this.db;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('unsaved', mode);
      const requests = ask(tx.objectStore('unsaved'));
      tx.oncomplete = () => resolve(requests.map((r) => r.result));
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }
}
