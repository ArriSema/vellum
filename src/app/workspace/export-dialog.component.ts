import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { PictureFormat, PictureIn, SmallerLevel } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { atBookmarks, byRanges, everyFew } from '../engine/split';
import { SideEngine, startSideEngine } from '../engine/side-engine';
import { IconComponent } from '../ui/icon/icon.component';

interface Copy {
  bytes: Uint8Array | null;
  failed?: string;
}

/** Other ways out than the PDF as it stands: a smaller copy, its pages as pictures, several PDFs, or one that is fixed or locked. */
@Component({
  selector: 'vl-export-dialog',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="vl-dialog" style="width: min(32rem, calc(100vw - 2rem))" aria-labelledby="export-title" (close)="closed()">
      <div class="px-6 py-5">
        <h2 id="export-title" class="text-base font-bold">{{ title() }}</h2>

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
        } @else if (studio.exporting()?.kind === 'images') {
          <p id="images-say" class="mt-4 text-sm text-ink-soft" role="status">
            @if (!images()) {
              Looking for images…
            } @else if (chosenImages().length === 0) {
              {{ images()!.length === 0 ? 'There are no images in this PDF. What looks like one may be drawn with lines, which only pictures of the pages can show.' : 'There are no images on this page.' }}
            } @else {
              {{ chosenImages().length === 1 ? '1 image, ' + chosenImages()[0].width + ' by ' + chosenImages()[0].height + ' dots.' : chosenImages().length + ' images, each once however often it is shown.' }}
              They come whole, even where the page shows only part of one.
            }
          </p>
          @if (images()?.length && studio.pages().length > 1) {
            <div class="mt-3 flex flex-wrap gap-x-5 gap-y-2" role="radiogroup" aria-label="Pages">
              @for (choice of imageChoices(); track choice.id) {
                <label class="flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
                  <input type="radio" name="image-pages" class="h-4 w-4 accent-accent" [checked]="imagesOf() === choice.id" (change)="imagesOf.set(choice.id)" />
                  {{ choice.label }}
                </label>
              }
            </div>
          }
        } @else if (studio.exporting()?.kind === 'split') {
          <fieldset class="mt-4">
            <legend class="text-sm text-ink-soft">Makes several PDFs of this one, together in a ZIP file.</legend>
            <div class="mt-3 flex flex-col gap-3">
              <label class="flex cursor-pointer items-center gap-2 text-sm text-ink">
                <input type="radio" name="split-by" class="h-4 w-4 accent-accent" [checked]="splitBy() === 'every'" (change)="splitBy.set('every')" />
                A file for every
                <input
                  #everyBox
                  type="number"
                  id="split-every"
                  min="1"
                  [max]="studio.pages().length"
                  class="vl-input w-16 px-2 py-1 text-center"
                  aria-label="Pages in each file"
                  [value]="every()"
                  (input)="every.set(+everyBox.value); splitBy.set('every')"
                />
                {{ every() === 1 ? 'page' : 'pages' }}
              </label>
              <label class="flex cursor-pointer items-center gap-2 text-sm text-ink">
                <input type="radio" name="split-by" class="h-4 w-4 accent-accent" [checked]="splitBy() === 'ranges'" (change)="splitBy.set('ranges')" />
                These pages
                <input
                  #rangesBox
                  id="split-ranges"
                  class="vl-input min-w-0 flex-1 px-2.5 py-1"
                  placeholder="1-3, 4, 5-"
                  aria-label="Pages for each file, such as 1-3, 4, 5-"
                  [value]="ranges()"
                  (input)="ranges.set(rangesBox.value); splitBy.set('ranges')"
                />
              </label>
              @if (chapters().length > 0) {
                <label class="flex cursor-pointer items-center gap-2 text-sm text-ink">
                  <input type="radio" name="split-by" class="h-4 w-4 accent-accent" [checked]="splitBy() === 'bookmarks'" (change)="splitBy.set('bookmarks')" />
                  A file for each bookmark, named after it
                </label>
              }
            </div>
            <p id="split-says" class="mt-3 min-h-5 text-sm" [class]="splitProblem() ? 'text-danger' : 'text-ink-soft'" role="status">
              {{ splitProblem() || (parts().length === 0 ? 'Say which pages go in each file.' : parts().length === 1 ? '1 file.' : parts().length + ' files.') }}
            </p>
          </fieldset>
        } @else if (studio.exporting()?.kind === 'protect') {
          <div class="mt-4 flex flex-col gap-4">
            <label class="flex cursor-pointer items-start gap-2.5">
              <input #flatBox id="protect-flatten" type="checkbox" class="mt-0.5 h-4 w-4 flex-none accent-accent" [checked]="flatten()" (change)="flatten.set(flatBox.checked)" />
              <span>
                <span class="block text-sm font-semibold text-ink">Flatten</span>
                <span class="block text-xs leading-5 text-ink-soft">
                  Form answers and mark-up become part of the page, so they can no longer be filled in, moved or deleted as such. What comments say is left out.
                </span>
              </span>
            </label>
            <div>
              <label class="flex cursor-pointer items-start gap-2.5">
                <input #lockBox id="protect-lock" type="checkbox" class="mt-0.5 h-4 w-4 flex-none accent-accent" [checked]="lock()" (change)="lock.set(lockBox.checked)" />
                <span>
                  <span class="block text-sm font-semibold text-ink">Ask for a password</span>
                  <span class="block text-xs leading-5 text-ink-soft">
                    The copy is encrypted, and opens only with it. Vellum does not keep the password, and nobody can recover it.
                  </span>
                </span>
              </label>
              @if (lock()) {
                <div class="mt-2 flex items-center gap-2 pl-6">
                  <input
                    #passwordBox
                    id="protect-password"
                    class="vl-input"
                    [type]="showing() ? 'text' : 'password'"
                    autocomplete="new-password"
                    placeholder="Password"
                    aria-label="Password"
                    [value]="password()"
                    (input)="password.set(passwordBox.value)"
                  />
                  <button type="button" class="vl-btn flex-none" [attr.aria-pressed]="showing()" (click)="showing.set(!showing())">
                    {{ showing() ? 'Hide' : 'Show' }}
                  </button>
                </div>
                @if (password().includes(',')) {
                  <p class="mt-1 pl-6 text-xs text-danger" role="alert">It cannot have a comma in it.</p>
                } @else if (password() && password().length < 10) {
                  <p class="mt-1 pl-6 text-xs text-warn" role="status">Short passwords can be guessed by a computer. Several words together are better.</p>
                }
              }
            </div>
          </div>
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
        } @else if (studio.exporting()?.kind === 'images' && studio.pendingCount() === 0) {
          <button type="button" id="btn-download-images" class="vl-btn-primary" [disabled]="studio.busy() || chosenImages().length === 0" (click)="takeImages()">
            <vl-icon name="download" [size]="16" />
            Download
          </button>
        } @else if (studio.exporting()?.kind === 'split' && studio.pendingCount() === 0) {
          <button type="button" id="btn-download-parts" class="vl-btn-primary" [disabled]="studio.busy() || parts().length === 0" (click)="split()">
            <vl-icon name="download" [size]="16" />
            Download
          </button>
        } @else if (studio.exporting()?.kind === 'protect' && studio.pendingCount() === 0) {
          <button type="button" id="btn-download-protected" class="vl-btn-primary" [disabled]="studio.busy() || !canProtect()" (click)="protect()">
            <vl-icon name="download" [size]="16" />
            Download
          </button>
        }
      </footer>
    </dialog>
  `
})
export class ExportDialogComponent {
  protected readonly studio = inject(PdfStudioService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly title = computed(() => {
    switch (this.studio.exporting()?.kind) {
      case 'smaller':
        return 'A smaller PDF';
      case 'images':
        return 'Take out the images';
      case 'split':
        return 'Split into files';
      case 'protect':
        return 'A flattened or locked copy';
      default:
        return 'Pages as pictures';
    }
  });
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
  private shrinker: SideEngine | null = null;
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

  /** The images in the document, once they have been looked for. */
  protected readonly images = signal<PictureIn[] | null>(null);
  protected readonly imagesOf = signal<'all' | 'this'>('all');
  protected readonly imageChoices = computed(() => [
    { id: 'all' as const, label: 'The whole document' },
    { id: 'this' as const, label: `Page ${this.studio.activePageIndex() + 1}` }
  ]);
  protected readonly chosenImages = computed(() => {
    const images = this.images() ?? [];
    return this.imagesOf() === 'all' ? images : images.filter((i) => i.pages.includes(this.studio.activePageIndex()));
  });

  protected readonly splitBy = signal<'every' | 'ranges' | 'bookmarks'>('every');
  protected readonly every = signal(1);
  protected readonly ranges = signal('');
  protected readonly chapters = computed(() => atBookmarks(this.studio.outline(), this.studio.pages().length));
  private readonly division = computed(() => {
    const count = this.studio.pages().length;
    if (this.splitBy() === 'bookmarks') return this.chapters();
    return this.splitBy() === 'every' ? everyFew(this.every(), count) : byRanges(this.ranges(), count);
  });
  protected readonly parts = computed(() => {
    const split = this.division();
    return typeof split === 'string' ? [] : split;
  });
  protected readonly splitProblem = computed(() => {
    const split = this.division();
    return typeof split === 'string' ? split : '';
  });

  protected readonly flatten = signal(false);
  protected readonly lock = signal(false);
  protected readonly password = signal('');
  protected readonly showing = signal(false);
  protected readonly canProtect = computed(() => (this.lock() ? this.password() !== '' && !this.password().includes(',') : this.flatten()));

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      const wanted = this.studio.exporting();
      const ready = this.studio.pendingCount() === 0;
      untracked(() => {
        if (wanted && !dialog.open) {
          if (this.chapters().length === 0 && this.splitBy() === 'bookmarks') this.splitBy.set('every');
          this.which.set(wanted.pages.length > 0 ? 'chosen' : 'all');
          if (wanted.lock !== undefined) {
            this.lock.set(wanted.lock);
            this.flatten.set(!wanted.lock);
          }
          dialog.showModal();
        } else if (!wanted && dialog.open) dialog.close();
        if (wanted?.kind === 'smaller' && ready) void this.measure();
        if (wanted?.kind === 'images' && ready) void this.lookForImages();
      });
    });
  }

  private async lookForImages(): Promise<void> {
    this.images.set(null);
    this.imagesOf.set('all');
    this.images.set(await this.studio.listPictures().catch(() => []));
  }

  protected takeImages(): void {
    const images = this.chosenImages();
    this.dialog().nativeElement.close();
    void this.studio.exportImages(images);
  }

  /** Makes both copies, as the only way to know how large they come out. */
  private async measure(): Promise<void> {
    const bytes = this.studio.current();
    if (!bytes || this.shrinker) return;
    const shrinker = (this.shrinker = startSideEngine());
    for (const { id } of this.levels) {
      this.working.set(id);
      this.percent.set(0);
      const copy: Copy = await shrinker
        .ask<Uint8Array>({ type: 'compress', bytes, level: id }, (part) => this.percent.set(Math.round(part * 100)))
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
    this.password.set('');
    this.showing.set(false);
    this.studio.exporting.set(null);
  }

  protected split(): void {
    const parts = this.parts();
    this.dialog().nativeElement.close();
    void this.studio.exportParts(parts);
  }

  protected protect(): void {
    const [flatten, password] = [this.flatten(), this.lock() ? this.password() : ''];
    this.dialog().nativeElement.close();
    void this.studio.exportProtected(flatten, password);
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
