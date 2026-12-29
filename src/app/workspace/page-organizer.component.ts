import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'vl-page-organizer',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-full flex-col overflow-hidden">
      <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line/70 px-6 py-4">
        <div>
          <h2 class="font-display text-lg font-semibold text-ink">Page Management</h2>
          <p class="text-xs text-ink-soft">
            Reorder, rotate, duplicate, extract, delete, or merge pages directly inside MuPDF.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="vl-btn-secondary text-xs"
            [disabled]="studio.busy()"
            (click)="studio.insertBlankPage(studio.pages().length - 1)"
          >
            <vl-icon name="plus" [size]="15" />
            <span>Insert Blank Page</span>
          </button>
          <button
            type="button"
            class="vl-btn-secondary text-xs"
            [disabled]="studio.busy()"
            (click)="mergeRequested.emit()"
          >
            <vl-icon name="merge" [size]="15" />
            <span>Merge Another PDF</span>
          </button>
          <button
            type="button"
            class="vl-btn-primary text-xs"
            (click)="studio.setTool('blackout')"
          >
            <span>Back to Document</span>
          </button>
        </div>
      </div>

      <div class="flex-1 overflow-y-auto bg-canvas/55 p-6">
        <div class="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          @for (page of studio.pages(); track page.index) {
            <div
              class="vl-card flex flex-col overflow-hidden p-3 transition-shadow hover:shadow-md"
              [class.ring-2]="studio.activePageIndex() === page.index"
              [class.ring-accent]="studio.activePageIndex() === page.index"
            >
              <button
                type="button"
                class="relative mb-3 overflow-hidden rounded-xl border border-line/60 bg-white"
                (click)="openPage(page.index)"
                title="Open page in editor"
              >
                @if (studio.thumbnails()[page.index]; as thumb) {
                  <img
                    [src]="thumb"
                    [alt]="'Page ' + (page.index + 1)"
                    class="block aspect-[3/4] w-full object-contain"
                    draggable="false"
                  />
                } @else {
                  <div class="flex aspect-[3/4] w-full items-center justify-center bg-canvas text-sm text-ink-faint">
                    Page {{ page.index + 1 }}
                  </div>
                }
              </button>

              <div class="mb-2 flex items-center justify-between">
                <span class="font-display text-sm font-semibold text-ink">Page {{ page.index + 1 }}</span>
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
                    <vl-icon name="chevron-left" [size]="15" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="page.index === studio.pages().length - 1 || studio.busy()"
                    (click)="studio.movePage(page.index, page.index + 1)"
                    title="Move later"
                    aria-label="Move page later"
                  >
                    <vl-icon name="chevron-right" [size]="15" />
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
                    <vl-icon name="rotate-left" [size]="14" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="studio.busy()"
                    (click)="studio.rotatePage(page.index, 90)"
                    title="Rotate 90° right"
                    aria-label="Rotate right"
                  >
                    <vl-icon name="rotate-right" [size]="14" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="studio.busy()"
                    (click)="studio.duplicatePage(page.index)"
                    title="Duplicate page"
                    aria-label="Duplicate page"
                  >
                    <vl-icon name="copy" [size]="14" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7"
                    [disabled]="studio.busy()"
                    (click)="studio.extractPage(page.index)"
                    title="Download this page as separate PDF"
                    aria-label="Extract page"
                  >
                    <vl-icon name="download" [size]="14" />
                  </button>
                  <button
                    type="button"
                    class="vl-icon-btn h-7 w-7 hover:text-danger"
                    [disabled]="studio.pages().length <= 1 || studio.busy()"
                    (click)="studio.deletePage(page.index)"
                    title="Delete page"
                    aria-label="Delete page"
                  >
                    <vl-icon name="trash" [size]="14" />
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

  protected round(v: number): number {
    return Math.round(v);
  }

  protected openPage(index: number): void {
    void this.studio.selectPage(index);
    this.studio.setTool('select');
  }
}
