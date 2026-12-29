import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';

@Component({
  selector: 'vl-page-rail',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside
      class="flex h-full w-48 flex-none flex-col gap-2 px-2.5 pb-3 pt-1"
      aria-label="Document pages"
    >
      <div class="flex items-center justify-between px-1.5">
        <span class="vl-eyebrow">Pages ({{ studio.pages().length }})</span>
        <button
          type="button"
          class="vl-icon-btn h-6 w-6"
          (click)="studio.setTool('pages')"
          title="All pages"
          aria-label="All pages"
        >
          <vl-icon name="grid_view" [size]="16" />
        </button>
      </div>

      <div class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-0.5 pb-2 pt-0.5">
        @for (page of studio.pages(); track page.index) {
          <div
            class="group relative flex flex-col items-center gap-1.5 rounded-2xl p-2 transition-all"
            [class]="
              studio.activePageIndex() === page.index
                ? 'bg-surface ring-2 ring-accent shadow-sm'
                : 'hover:bg-surface/65'
            "
          >
            <button
              type="button"
              class="relative w-full overflow-hidden rounded-md border border-line/70 bg-white shadow-sm"
              (click)="studio.selectPage(page.index)"
              [attr.aria-current]="studio.activePageIndex() === page.index ? 'page' : null"
            >
              @if (studio.thumbnails()[page.index]; as thumbUrl) {
                <img
                  [src]="thumbUrl"
                  [alt]="'Page ' + (page.index + 1)"
                  class="block w-full object-contain"
                  draggable="false"
                />
              } @else {
                <div class="flex aspect-[3/4] w-full items-center justify-center bg-canvas text-xs text-ink-faint">
                  {{ page.index + 1 }}
                </div>
              }

              @if (pendingCountForPage(page.index) > 0) {
                <span
                  class="absolute right-1.5 top-1.5 rounded-full bg-danger px-1.5 py-0.5 text-[0.6875rem] font-bold leading-none text-surface shadow-sm"
                >
                  {{ pendingCountForPage(page.index) }}
                </span>
              }
            </button>

            <div class="flex w-full items-center justify-between px-0.5">
              <span
                class="text-xs font-medium"
                [class]="studio.activePageIndex() === page.index ? 'text-accent font-semibold' : 'text-ink-soft'"
              >
                Page {{ page.index + 1 }}
              </span>

              <div class="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                <button
                  type="button"
                  class="vl-icon-btn h-6 w-6"
                  (click)="studio.rotatePage(page.index, 90)"
                  title="Rotate 90° clockwise"
                  [disabled]="studio.busy()"
                  aria-label="Rotate page"
                >
                  <vl-icon name="rotate_right" [size]="14" />
                </button>
                <button
                  type="button"
                  class="vl-icon-btn h-6 w-6 hover:text-danger"
                  [disabled]="studio.pages().length <= 1 || studio.busy()"
                  (click)="studio.deletePage(page.index)"
                  title="Delete page"
                  aria-label="Delete page"
                >
                  <vl-icon name="delete" [size]="14" />
                </button>
              </div>
            </div>
          </div>
        }
      </div>

      <div class="flex flex-col gap-1.5 pt-1">
        <button
          type="button"
          class="vl-round-btn w-full justify-center text-xs"
          [disabled]="studio.busy()"
          (click)="studio.insertBlankPage()"
        >
          <vl-icon name="add" [size]="16" />
          <span>Blank page</span>
        </button>
        <button
          type="button"
          class="vl-round-btn w-full justify-center text-xs"
          [disabled]="studio.busy()"
          (click)="mergeRequested.emit()"
        >
          <vl-icon name="library_add" [size]="16" />
          <span>Merge PDF</span>
        </button>
      </div>
    </aside>
  `
})
export class PageRailComponent {
  protected readonly studio = inject(PdfStudioService);
  readonly mergeRequested = output<void>();

  protected pendingCountForPage(pageIndex: number): number {
    const r = this.studio.redactions().filter((x) => x.pageIndex === pageIndex).length;
    const t = this.studio.textEdits().filter((x) => x.pageIndex === pageIndex).length;
    return r + t;
  }
}
