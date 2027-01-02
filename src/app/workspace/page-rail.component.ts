import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, output, signal } from '@angular/core';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { ContentsListComponent } from '../reader/contents-list.component';
import { PageImageComponent } from '../reader/page-image.component';
import { IconComponent } from '../ui/icon/icon.component';

@Component({
  selector: 'vl-page-rail',
  standalone: true,
  imports: [ContentsListComponent, IconComponent, PageImageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside
      class="flex h-full w-48 flex-none flex-col gap-2 px-2.5 pb-3 pt-1"
      aria-label="Document pages"
    >
      <div class="flex items-center justify-between px-1.5">
        @if (studio.outline().length > 0) {
          <div class="flex items-center gap-0.5 rounded-full bg-surface/80 p-0.5 shadow-sm">
            @for (view of views; track view.id) {
              <button
                type="button"
                class="rounded-full px-2.5 py-1 text-xs font-medium transition-colors"
                [class]="showing() === view.id ? 'bg-accent-soft text-accent' : 'text-ink-soft hover:text-ink'"
                [attr.aria-pressed]="showing() === view.id"
                (click)="chosen.set(view.id)"
              >
                {{ view.label }}
              </button>
            }
          </div>
        } @else {
          <span class="vl-eyebrow">Pages ({{ studio.pages().length }})</span>
        }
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

      @if (showing() === 'contents') {
        <vl-contents-list class="min-h-0 flex-1 overflow-y-auto pb-2" (followed)="closeIfSmall()" />
      } @else {
        <div class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-0.5 pb-2 pt-0.5">
          @for (page of studio.pages(); track page.index) {
            <div
              [attr.data-thumb]="page.index"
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
                (click)="studio.selectPage(page.index); closeIfSmall()"
                [attr.aria-current]="studio.activePageIndex() === page.index ? 'page' : null"
              >
                <vl-page-image
                  class="w-full"
                  [style.aspect-ratio]="page.width + ' / ' + page.height"
                  [pageIndex]="page.index"
                  [scale]="320 / page.width"
                />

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
                    (click)="studio.deletePages([page.index])"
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
            <span>Add files</span>
          </button>
        </div>
      }
      <button
        type="button"
        id="btn-details"
        class="vl-round-btn w-full justify-center text-xs"
        [class.text-accent]="studio.activeTool() === 'metadata'"
        [attr.aria-pressed]="studio.activeTool() === 'metadata'"
        (click)="studio.setTool(studio.activeTool() === 'metadata' ? 'select' : 'metadata'); closeIfSmall()"
        title="See and scrub the file's hidden data"
      >
        <vl-icon name="policy" [size]="16" />
        <span>Metadata</span>
        @if (studio.metadataIssueCount() > 0) {
          <span class="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warn-soft px-1 text-[0.6875rem] font-bold text-warn">
            {{ studio.metadataIssueCount() }}
          </span>
        }
      </button>
    </aside>
  `
})
export class PageRailComponent {
  protected readonly studio = inject(PdfStudioService);
  readonly mergeRequested = output<void>();

  protected readonly views = [
    { id: 'pages', label: 'Pages' },
    { id: 'contents', label: 'Contents' }
  ] as const;
  protected readonly chosen = signal<'pages' | 'contents'>('pages');
  protected readonly showing = computed(() => (this.studio.outline().length > 0 ? this.chosen() : 'pages'));

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    // Keeps the page being read in sight.
    afterRenderEffect(() => {
      this.showing();
      host.querySelector(`[data-thumb="${this.studio.activePageIndex()}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  }

  /** On a phone the rail covers half the page, so it goes once it has been used. */
  protected closeIfSmall(): void {
    if (window.innerWidth < 768) this.studio.sidebarOpen.set(false);
  }

  protected pendingCountForPage(pageIndex: number): number {
    const r = this.studio.redactions().filter((x) => x.pageIndex === pageIndex).length;
    const t = this.studio.textEdits().filter((x) => x.pageIndex === pageIndex).length;
    return r + t + this.studio.signatures().filter((x) => x.pageIndex === pageIndex).length;
  }
}
