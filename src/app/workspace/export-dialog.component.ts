import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { PictureFormat, SmallerLevel } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { Shrinker, startShrinker } from '../engine/smaller';
import { IconComponent } from '../ui/icon/icon.component';

interface Copy {
  bytes: Uint8Array | null;
  failed?: string;
}

/** Other ways out than the PDF as it stands: a smaller copy, or its pages as pictures. */
@Component({
  selector: 'vl-export-dialog',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="vl-dialog" style="width: min(32rem, calc(100vw - 2rem))" aria-labelledby="export-title" (close)="closed()">
      <div class="px-6 py-5">
        <h2 id="export-title" class="text-base font-bold">Export another way</h2>
        <div class="mt-3 flex gap-1 rounded-full bg-canvas p-1" role="group" aria-label="What to export">
          @for (kind of kinds; track kind.id) {
            <button
              type="button"
              class="flex-1 rounded-full px-3 py-1.5 text-sm font-semibold transition-colors"
              [class]="studio.exporting()?.kind === kind.id ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:text-ink'"
              [attr.aria-pressed]="studio.exporting()?.kind === kind.id"
              (click)="show(kind.id)"
            >
              {{ kind.label }}
            </button>
          }
        </div>

        @if (studio.pendingCount() > 0) {
          <p class="mt-4 text-sm text-ink-soft">
            Some changes are only staged. They have to be applied first, or a copy would still hold what they change or remove.
          </p>
          <button type="button" class="vl-btn-primary mt-3" [disabled]="studio.busy()" (click)="apply()">
            <vl-icon name="done_all" [size]="16" />
            Apply them
          </button>
        } @else if (studio.exporting()?.kind === 'smaller') {
          <p class="mt-4 text-sm text-ink-soft">
            This PDF is {{ sizeOf(now()) }}. Words and drawings stay sharp; pictures, scanned pages among them, lose detail, so keep the original.
          </p>
          <ul class="mt-3 flex flex-col gap-2" aria-live="polite">
            @for (level of levels; track level.id) {
              <li class="flex items-center gap-3 rounded-2xl border border-line px-4 py-3">
                <div class="min-w-0 flex-1">
                  <p class="text-sm font-semibold text-ink">{{ level.label }}</p>
                  <p class="text-xs text-ink-soft">{{ level.about }}</p>
                  @let copy = copies()[level.id];
                  <p class="mt-1 text-sm" [attr.data-size]="level.id">
                    @if (!copy) {
                      <span class="text-ink-faint">{{ working() === level.id ? 'Working it out, ' + percent() + '%' : 'Waiting' }}</span>
                    } @else if (copy.failed) {
                      <span class="text-danger">{{ copy.failed }}</span>
                    } @else if (saving(copy) < 1) {
                      <span class="text-ink-soft">No smaller: there is little in this file to save.</span>
                    } @else {
                      <span class="font-semibold text-ink">{{ sizeOf(copy.bytes!.length) }}</span>
                      <span class="text-ink-soft">, {{ saving(copy) }}% smaller</span>
                    }
                  </p>
                </div>
                <button
                  type="button"
                  class="vl-btn-secondary flex-none"
                  [disabled]="!copy?.bytes || saving(copy!) < 1"
                  (click)="studio.downloadSmaller(copy!.bytes!); dialog.close()"
                  [attr.aria-label]="'Download: ' + level.label"
                >
                  <vl-icon name="download" [size]="16" />
                  Download
                </button>
              </li>
            }
          </ul>
        } @else {
          <div class="mt-4 flex flex-col gap-4">
            <fieldset>
              <legend class="text-sm font-semibold text-ink">Pages</legend>
              <div class="mt-1.5 flex flex-wrap gap-x-5 gap-y-2">
                @for (choice of choices(); track choice.id) {
                  <label class="flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
                    <input type="radio" name="export-pages" class="h-4 w-4 accent-accent" [checked]="which() === choice.id" (change)="which.set(choice.id)" />
                    {{ choice.label }}
                  </label>
                }
              </div>
            </fieldset>
            <fieldset>
              <legend class="text-sm font-semibold text-ink">Kind</legend>
              <div class="mt-1.5 flex flex-wrap gap-x-5 gap-y-2">
                @for (choice of formats; track choice.id) {
                  <label class="flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
                    <input type="radio" name="export-format" class="h-4 w-4 accent-accent" [checked]="format() === choice.id" (change)="format.set(choice.id)" />
                    {{ choice.label }}
                  </label>
                }
              </div>
            </fieldset>
            <fieldset>
              <legend class="text-sm font-semibold text-ink">Size</legend>
              <div class="mt-1.5 flex flex-wrap gap-x-5 gap-y-2">
                @for (choice of sizes; track choice.dpi) {
                  <label class="flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
                    <input type="radio" name="export-dpi" class="h-4 w-4 accent-accent" [checked]="dpi() === choice.dpi" (change)="dpi.set(choice.dpi)" />
                    {{ choice.label }}
                  </label>
                }
              </div>
            </fieldset>
            @if (pages().length > 1) {
              <p class="text-xs text-ink-faint">The {{ pages().length }} pictures come together in one ZIP file.</p>
            }
          </div>
        }
      </div>
      <footer class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
        <button type="button" class="vl-btn-secondary" (click)="dialog.close()">Close</button>
        @if (studio.exporting()?.kind === 'pictures' && studio.pendingCount() === 0) {
          <button type="button" id="btn-download-pictures" class="vl-btn-primary" [disabled]="studio.busy()" (click)="download()">
            <vl-icon name="download" [size]="16" />
            Download {{ pages().length === 1 ? '1 picture' : pages().length + ' pictures' }}
          </button>
        }
      </footer>
    </dialog>
  `
})
export class ExportDialogComponent {
  protected readonly studio = inject(PdfStudioService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly kinds = [
    { id: 'smaller', label: 'Smaller PDF' },
    { id: 'pictures', label: 'Pages as pictures' }
  ] as const;
  protected readonly levels = [
    { id: 'good', label: 'Good for printing', about: 'Pictures at about 170 dots to the inch' },
    { id: 'least', label: 'As small as it goes', about: 'Pictures at about 100 dots to the inch, for reading on a screen' }
  ] as const;
  protected readonly formats: { id: PictureFormat; label: string }[] = [
    { id: 'jpg', label: 'JPG, smaller' },
    { id: 'png', label: 'PNG, exact' }
  ];
  protected readonly sizes = [
    { dpi: 150, label: 'For a screen' },
    { dpi: 300, label: 'For print' }
  ];

  protected readonly copies = signal<Partial<Record<SmallerLevel, Copy>>>({});
  protected readonly working = signal<SmallerLevel | null>(null);
  protected readonly percent = signal(0);
  private shrinker: Shrinker | null = null;
  protected readonly now = computed(() => this.studio.size());

  protected readonly format = signal<PictureFormat>('jpg');
  protected readonly dpi = signal(150);
  protected readonly which = signal<'chosen' | 'all' | 'this'>('all');
  protected readonly choices = computed(() => {
    const [count, chosen] = [this.studio.pages().length, this.studio.exporting()?.pages.length ?? 0];
    return [
      ...(chosen > 0 ? [{ id: 'chosen' as const, label: `The ${chosen} selected` }] : []),
      { id: 'all' as const, label: count === 1 ? 'The only page' : `All ${count}` },
      ...(count > 1 ? [{ id: 'this' as const, label: `Page ${this.studio.activePageIndex() + 1}` }] : [])
    ];
  });
  protected readonly pages = computed<number[]>(() => {
    if (this.which() === 'chosen') return this.studio.exporting()?.pages ?? [];
    return this.which() === 'this' ? [this.studio.activePageIndex()] : this.studio.pages().map((p) => p.index);
  });

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      const wanted = this.studio.exporting();
      const ready = this.studio.pendingCount() === 0;
      untracked(() => {
        if (wanted && !dialog.open) {
          this.which.set(wanted.pages.length > 0 ? 'chosen' : 'all');
          dialog.showModal();
        } else if (!wanted && dialog.open) dialog.close();
        if (wanted?.kind === 'smaller' && ready) void this.measure();
      });
    });
  }

  protected show(kind: 'smaller' | 'pictures'): void {
    this.studio.exporting.update((e) => e && { ...e, kind });
  }

  /** Makes both copies, as the only way to know how large they come out. */
  private async measure(): Promise<void> {
    const bytes = this.studio.current();
    if (!bytes || this.shrinker) return;
    const shrinker = (this.shrinker = startShrinker());
    for (const { id } of this.levels) {
      this.working.set(id);
      this.percent.set(0);
      const copy: Copy = await shrinker
        .run(bytes, id, (part) => this.percent.set(Math.round(part * 100)))
        .then((made) => ({ bytes: made }))
        .catch((err: Error) => ({ bytes: null, failed: err.message }));
      // Closed meanwhile, or opened again on something else.
      if (this.shrinker !== shrinker) return;
      this.copies.update((c) => ({ ...c, [id]: copy }));
    }
    this.working.set(null);
  }

  protected async apply(): Promise<void> {
    const report = await this.studio.applyPendingChanges();
    // What the check found is shown in the panel behind this.
    if (!report?.verified) this.dialog().nativeElement.close();
  }

  protected closed(): void {
    this.shrinker?.stop();
    this.shrinker = null;
    this.copies.set({});
    this.working.set(null);
    this.studio.exporting.set(null);
  }

  protected download(): void {
    const pages = this.pages();
    this.dialog().nativeElement.close();
    void this.studio.exportPictures(pages, this.format(), this.dpi());
  }

  protected saving(copy: Copy): number {
    return copy.bytes ? Math.floor((1 - copy.bytes.length / this.now()) * 100) : 0;
  }

  protected sizeOf(bytes: number): string {
    if (bytes < 1e6) return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
    return `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;
  }
}
