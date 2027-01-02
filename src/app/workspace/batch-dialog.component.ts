import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { BatchTarget, converted } from '../engine/batch';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { SideEngine, startSideEngine } from '../engine/side-engine';
import { ACCEPTED, inOrder } from '../engine/source-files';
import { Packed, download, freshNames, zipOf } from '../engine/zip';
import { IconComponent } from '../ui/icon/icon.component';

interface Item {
  file: File;
  state: 'waiting' | 'working' | 'done' | 'failed';
  says: string;
}

const TYPES: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png' };

/** Converts several files in one go, without opening any of them. What can be made is made, and what cannot is said. */
@Component({
  selector: 'vl-batch-dialog',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="vl-dialog" style="width: min(34rem, calc(100vw - 2rem))" aria-labelledby="batch-title" (close)="closed()" (dragover)="$event.preventDefault(); $event.stopPropagation()" (drop)="onDrop($event)">
      <div class="px-6 py-5">
        <h2 id="batch-title" class="text-base font-bold">Convert several files</h2>
        <p class="mt-1 text-sm text-ink-soft">They are converted on this device, and what comes out is downloaded together. The files themselves stay as they are.</p>

        <fieldset class="mt-4" [disabled]="running()">
          <legend class="text-sm font-semibold text-ink">Into</legend>
          <div class="mt-1.5 grid gap-x-5 gap-y-2 sm:grid-cols-2">
            @for (choice of targets; track choice.id) {
              <label class="flex cursor-pointer items-start gap-2 text-sm text-ink">
                <input type="radio" name="batch-target" [id]="'batch-' + choice.id" class="mt-0.5 h-4 w-4 flex-none accent-accent" [checked]="target() === choice.id" (change)="choose(choice.id)" />
                <span>{{ choice.label }}<span class="block text-xs leading-4 text-ink-faint">{{ choice.about }}</span></span>
              </label>
            }
          </div>
          @if (target() === 'jpg' || target() === 'png') {
            <div class="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2" role="radiogroup" aria-label="Size of the pages">
              @for (choice of sizes; track choice.dpi) {
                <label class="flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
                  <input type="radio" name="batch-dpi" class="h-4 w-4 accent-accent" [checked]="dpi() === choice.dpi" (change)="dpi.set(choice.dpi)" />
                  {{ choice.label }}
                </label>
              }
            </div>
          }
        </fieldset>

        <div class="mt-4 flex items-center justify-between gap-3">
          <p class="text-sm font-semibold text-ink">{{ items().length === 0 ? 'Files' : items().length === 1 ? '1 file' : items().length + ' files' }}</p>
          <div class="flex gap-1">
            @if (items().length > 0) {
              <button type="button" class="vl-btn py-1 text-xs" [disabled]="running()" (click)="items.set([])">Clear</button>
            }
            <button type="button" id="btn-batch-add" class="vl-btn-secondary py-1 text-xs" [disabled]="running()" (click)="picker.click()">
              <vl-icon name="add" [size]="16" />
              Add files
            </button>
          </div>
          <input #picker id="batch-files" type="file" multiple [accept]="accepted" class="hidden" (change)="onPicked(picker)" />
        </div>
        @if (items().length > 0) {
          <ul class="mt-2 max-h-56 overflow-y-auto rounded-2xl border border-line" aria-live="polite">
            @for (item of items(); track $index) {
              <li class="flex items-center gap-3 border-b border-line/60 px-3 py-1.5 text-sm last:border-b-0" [attr.data-batch]="item.state">
                <span class="min-w-0 flex-1 truncate text-ink" [title]="item.file.name">{{ item.file.name }}</span>
                @switch (item.state) {
                  @case ('waiting') {
                    <button type="button" class="vl-icon-btn h-6 w-6" [disabled]="running()" (click)="remove(item)" [attr.aria-label]="'Leave out ' + item.file.name" title="Leave out">
                      <vl-icon name="close" [size]="14" />
                    </button>
                  }
                  @case ('done') {
                    <span class="flex flex-none items-center gap-1 text-xs text-ok"><vl-icon name="check" [size]="16" />{{ item.says }}</span>
                  }
                  @case ('failed') {
                    <span class="max-w-[60%] text-right text-xs text-danger">{{ item.says }}</span>
                  }
                  @default {
                    <span class="flex-none text-xs text-ink-soft">{{ item.says }}</span>
                  }
                }
              </li>
            }
          </ul>
        } @else {
          <p class="mt-2 rounded-2xl border border-dashed border-line px-4 py-6 text-center text-sm text-ink-faint">Add PDFs and pictures, or drop them here.</p>
        }
        <p id="batch-says" class="mt-3 min-h-5 text-sm text-ink-soft" role="status">{{ outcome() }}</p>
      </div>
      <footer class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
        <button type="button" class="vl-btn-secondary" (click)="running() ? stop() : dialog.close()">{{ running() ? 'Stop' : 'Close' }}</button>
        <button type="button" id="btn-batch-start" class="vl-btn-primary" [disabled]="running() || items().length === 0" (click)="convert()">
          <vl-icon name="download" [size]="16" />
          Convert
        </button>
      </footer>
    </dialog>
  `
})
export class BatchDialogComponent {
  private readonly studio = inject(PdfStudioService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly accepted = ACCEPTED;
  protected readonly targets: { id: BatchTarget; label: string; about: string }[] = [
    { id: 'pdf', label: 'PDFs', about: 'One for each picture' },
    { id: 'smaller', label: 'Smaller PDFs', about: 'With pictures still good for printing' },
    { id: 'jpg', label: 'JPG pictures', about: 'One for each page' },
    { id: 'png', label: 'PNG pictures', about: 'One for each page, exact but larger' }
  ];
  protected readonly sizes = [
    { dpi: 150, label: 'Pages for a screen' },
    { dpi: 300, label: 'Pages for print' }
  ];

  protected readonly items = signal<Item[]>([]);
  protected readonly target = signal<BatchTarget>('jpg');
  protected readonly dpi = signal(150);
  protected readonly outcome = signal('');
  private readonly engine = signal<SideEngine | null>(null);
  protected readonly running = computed(() => this.engine() !== null);
  private stopped = false;

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.studio.batching() && !dialog.open) dialog.showModal();
    });
  }

  protected add(files: File[]): void {
    if (this.running() || files.length === 0) return;
    this.outcome.set('');
    this.items.update((list) => [...list, ...inOrder(files).map((file) => ({ file, state: 'waiting' as const, says: '' }))]);
  }

  protected onPicked(picker: HTMLInputElement): void {
    const files = [...(picker.files ?? [])];
    picker.value = '';
    this.add(files);
  }

  protected remove(item: Item): void {
    this.items.update((list) => list.filter((x) => x !== item));
  }

  protected choose(target: BatchTarget): void {
    this.target.set(target);
    this.outcome.set('');
    // The same files can be made into something else.
    this.items.update((list) => list.map((x) => ({ ...x, state: 'waiting', says: '' })));
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    event.stopPropagation();
    this.add([...(event.dataTransfer?.files ?? [])]);
  }

  private mark(index: number, change: Partial<Item>): void {
    this.items.update((list) => list.map((x, i) => (i === index ? { ...x, ...change } : x)));
  }

  /** Every file made, in turn. One that fails is passed over. */
  private async *made(files: File[]): AsyncGenerator<Packed> {
    const choice = { target: this.target(), dpi: this.dpi() };
    const name = freshNames();
    const folder = freshNames();
    for (const [i, file] of files.entries()) {
      let count = 0;
      let own: string | null = null;
      this.mark(i, { state: 'working', says: 'Reading' });
      try {
        for await (const part of converted(this.engine()!, file, choice, (says) => this.mark(i, { says }))) {
          count++;
          const [into, ...rest] = part.name.split('/');
          // Two files can have the same name, and their pages must not be mixed.
          if (rest.length > 0) own ??= folder(into);
          yield { ...part, name: name(own ? `${own}/${rest.join('/')}` : part.name) };
        }
        this.mark(i, { state: 'done', says: count === 1 ? '1 file' : `${count} files` });
      } catch (err) {
        if (this.stopped) return;
        const before = count === 0 ? '' : ` The ${count === 1 ? 'page' : `${count} pages`} before it came out.`;
        this.mark(i, { state: 'failed', says: (err as Error).message + before });
        // It may have been left unwell by the file.
        this.engine()!.stop();
        this.engine.set(startSideEngine());
      }
    }
  }

  protected async convert(): Promise<void> {
    if (this.running()) return;
    this.stopped = false;
    this.outcome.set('');
    this.items.update((list) => list.map((x) => ({ ...x, state: 'waiting', says: '' })));
    this.engine.set(startSideEngine());
    const files = this.items().map((x) => x.file);
    let count = 0;
    let only: Packed | null = null;
    const counted = async function* (parts: AsyncGenerator<Packed>): AsyncGenerator<Packed> {
      for await (const part of parts) {
        only = ++count === 1 ? part : null;
        yield part;
      }
    };
    try {
      const zip = await zipOf(counted(this.made(files)));
      if (this.stopped) return;
      const one = only as Packed | null;
      const failed = this.items().filter((x) => x.state === 'failed').length;
      const not = failed === 0 ? '' : ` ${failed === 1 ? '1 file' : `${failed} files`} could not be converted.`;
      if (count === 0) this.outcome.set('Nothing could be converted.');
      else if (one) {
        download(one.bytes, one.name, TYPES[one.name.slice(-3)]);
        this.outcome.set(`Downloaded ${one.name}.${not}`);
      } else {
        download(zip, 'vellum-converted.zip', 'application/zip');
        this.outcome.set(`Downloaded ${count} files in vellum-converted.zip.${not}`);
      }
    } catch (err) {
      this.outcome.set(`Nothing was downloaded: ${(err as Error).message}`);
    } finally {
      this.engine()?.stop();
      this.engine.set(null);
    }
  }

  protected stop(): void {
    this.stopped = true;
    this.engine()?.stop();
    this.items.update((list) => list.map((x) => ({ ...x, state: 'waiting', says: '' })));
    this.outcome.set('Stopped. Nothing was downloaded.');
  }

  protected closed(): void {
    if (this.running()) this.stop();
    this.items.set([]);
    this.outcome.set('');
    this.studio.batching.set(false);
  }
}
