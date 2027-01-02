import { CdkDrag, CdkDropList } from '@angular/cdk/drag-drop';
import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, output } from '@angular/core';
import { moveTogether } from '../engine/page-order';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { PageImageComponent } from '../reader/page-image.component';
import { IconComponent } from '../ui/icon/icon.component';

@Component({
  selector: 'vl-page-organizer',
  standalone: true,
  imports: [CdkDrag, CdkDropList, IconComponent, PageImageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-full flex-col overflow-hidden">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-6 py-4">
        <div>
          <h2 class="font-display text-lg font-semibold text-ink">Pages</h2>
          <p class="text-xs text-ink-soft">
            Drag pages to reorder them. Select several to move, download or delete them together.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          @if (selected().size > 0) {
            <span class="text-xs font-medium text-ink-soft" role="status">{{ selected().size }} selected</span>
            <button type="button" class="vl-btn-secondary text-xs" [disabled]="studio.busy()" (click)="studio.extractPages(chosen())">
              <vl-icon name="download" [size]="16" />
              <span>Download</span>
            </button>
            <button type="button" class="vl-btn-secondary text-xs" [disabled]="studio.busy()" (click)="studio.exportOtherwise('pictures', chosen())">
              <vl-icon name="image" [size]="16" />
              <span>As pictures</span>
            </button>
            <button
              type="button"
              id="btn-delete-selected"
              class="vl-btn-danger text-xs"
              [disabled]="studio.busy() || selected().size >= studio.pages().length"
              (click)="studio.deletePages(chosen())"
            >
              <vl-icon name="delete" [size]="16" />
              <span>Delete</span>
            </button>
            <button type="button" class="vl-btn text-xs" (click)="selected.set(none)">Clear</button>
          }
          <button
            type="button"
            class="vl-btn-secondary text-xs"
            [disabled]="studio.busy()"
            (click)="studio.insertBlankPage(studio.pages().length - 1)"
          >
            <vl-icon name="add" [size]="16" />
            <span>Blank page</span>
          </button>
          <button
            type="button"
            class="vl-btn-secondary text-xs"
            [disabled]="studio.busy()"
            (click)="mergeRequested.emit()"
            title="Add PDFs or pictures at the end"
          >
            <vl-icon name="library_add" [size]="16" />
            <span>Add files</span>
          </button>
          <button
            type="button"
            class="vl-btn-primary text-xs"
            (click)="studio.setTool('select')"
          >
            <span>Back to the page</span>
          </button>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto bg-canvas/55 p-6">
        <div class="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
          cdkDropList
          cdkDropListOrientation="mixed"
          [cdkDropListDisabled]="studio.busy()"
          (cdkDropListDropped)="drop($event.previousIndex, $event.currentIndex)"
        >
          @for (page of studio.pages(); track page.index) {
            <div
              cdkDrag
              [cdkDragStartDelay]="{ touch: 250, mouse: 0 }"
              [attr.data-card]="page.index"
              class="vl-card flex cursor-grab flex-col overflow-hidden p-3 transition-shadow hover:shadow-md"
              [class.ring-2]="studio.activePageIndex() === page.index"
              [class.ring-accent]="studio.activePageIndex() === page.index"
            >
              <button
                type="button"
                class="relative mb-3 flex items-center justify-center overflow-hidden rounded-xl border border-line/60 bg-canvas"
                [style.aspect-ratio]="frame()"
                (click)="openPage(page.index)"
                title="Open page in editor"
              >
                <vl-page-image
                  class="bg-white shadow-sm"
                  [style.aspect-ratio]="page.width / page.height"
                  [style.width.%]="Math.min(100, (100 * page.width) / page.height / frame())"
                  [pageIndex]="page.index" [scale]="480 / page.width" />
              </button>

              <div class="mb-2 flex items-center justify-between">
                <label class="flex cursor-pointer items-center gap-2 font-display text-sm font-semibold text-ink">
                  <input
                    type="checkbox"
                    class="h-4 w-4 accent-accent"
                    [checked]="selected().has(page.index)"
                    (click)="toggle(page.index, $event.shiftKey)"
                    [attr.aria-label]="'Select page ' + (page.index + 1)"
                  />
                  Page {{ page.index + 1 }}
                </label>
                <span class="font-mono text-[0.6875rem] text-ink-faint">
                  {{ round(page.width) }}×{{ round(page.height) }} pt
                </span>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-1 border-t border-line/60 pt-2">
                <div class="flex items-center gap-0.5">
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="page.index === 0 || studio.busy()"
                    (click)="studio.movePage(page.index, page.index - 1)"
                    title="Move earlier"
                    aria-label="Move page earlier"
                  >
                    <vl-icon name="chevron_left" [size]="16" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="page.index === studio.pages().length - 1 || studio.busy()"
                    (click)="studio.movePage(page.index, page.index + 1)"
                    title="Move later"
                    aria-label="Move page later"
                  >
                    <vl-icon name="chevron_right" [size]="16" />
                  </button>
                </div>

                <div class="flex items-center gap-0.5">
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="studio.busy()"
                    (click)="studio.rotatePage(page.index, -90)"
                    title="Rotate 90° left"
                    aria-label="Rotate left"
                  >
                    <vl-icon name="rotate_left" [size]="16" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="studio.busy()"
                    (click)="studio.rotatePage(page.index, 90)"
                    title="Rotate 90° right"
                    aria-label="Rotate right"
                  >
                    <vl-icon name="rotate_right" [size]="16" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="studio.busy()"
                    (click)="studio.duplicatePage(page.index)"
                    title="Duplicate page"
                    aria-label="Duplicate page"
                  >
                    <vl-icon name="content_copy" [size]="16" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="studio.busy()"
                    (click)="studio.extractPages([page.index])"
                    title="Download this page as separate PDF"
                    aria-label="Extract page"
                  >
                    <vl-icon name="download" [size]="16" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7 hover:text-danger"
                    [disabled]="studio.pages().length <= 1 || studio.busy()"
                    (click)="studio.deletePages([page.index])"
                    title="Delete page"
                    aria-label="Delete page"
                  >
                    <vl-icon name="delete" [size]="16" />
                  </button>
                </div>
              </div>
            </div>
          }
        </div>
      </div>
    </div>
  `
})
export class PageOrganizerComponent {
  protected readonly studio = inject(PdfStudioService);
  readonly mergeRequested = output<void>();

  protected readonly none: ReadonlySet<number> = new Set();
  /** Starts afresh whenever the pages change, as the numbers then mean other pages. */
  protected readonly Math = Math;
  /** The shape of every card's picture: that of the pages, or a square if some are upright and some wide. */
  protected readonly frame = computed(() => {
    const wide = this.studio.pages().filter((p) => p.width > p.height).length;
    return wide === 0 ? 3 / 4 : wide === this.studio.pages().length ? 4 / 3 : 1;
  });
  protected readonly selected = linkedSignal<number, ReadonlySet<number>>({ source: this.studio.layoutVersion, computation: () => this.none });
  protected readonly chosen = computed(() => [...this.selected()]);
  private lastToggled = 0;

  protected toggle(page: number, range: boolean): void {
    const next = new Set(this.selected());
    const on = !next.has(page);
    const [from, to] = range ? [Math.min(page, this.lastToggled), Math.max(page, this.lastToggled)] : [page, page];
    for (let p = from; p <= to; p++) {
      if (on) next.add(p);
      else next.delete(p);
    }
    this.lastToggled = page;
    this.selected.set(next);
  }

  protected drop(from: number, to: number): void {
    void this.studio.reorderPages(moveTogether(this.studio.pages().length, from, to, this.selected()));
  }

  protected round(v: number): number {
    return Math.round(v);
  }

  protected openPage(index: number): void {
    this.studio.selectPage(index);
    this.studio.setTool('select');
  }
}
