import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  HostListener,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild
} from '@angular/core';
import { PagePlace } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { FindBarComponent } from '../reader/find-bar.component';
import { PAGE_GAP, PageLayout, firstOfRow, layOutPages, openingZoom, pageAt, rowOf, rowSizes } from '../reader/page-layout';
import { selectedSpans, steadySelection } from '../reader/text-layer';
import { IconComponent } from '../ui/icon/icon.component';
import { PageViewComponent } from './page-view.component';

/** A point of a page (in points), and where in the window it is to be kept (in pixels). */
interface Anchor {
  pageIndex: number;
  x: number;
  y: number;
  atX: number;
  atY: number;
}

/** The document as one scrolling column. Only the pages near the window are there; the rest are empty room. */
@Component({
  selector: 'vl-pdf-canvas',
  standalone: true,
  imports: [IconComponent, PageViewComponent, FindBarComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="relative h-full w-full overflow-hidden bg-canvas/55">
      <div
        #scroller
        id="page-scroller"
        class="h-full w-full overflow-x-auto overflow-y-scroll focus:outline-none"
        style="overflow-anchor: none"
        tabindex="0"
        role="region"
        aria-label="Document"
        (scroll)="onScroll()"
        (wheel)="onWheel($event)"
        (pointerdown)="startPan($event)"
        (pointermove)="pan($event)"
        (pointerup)="endPan()"
        (pointercancel)="endPan()"
      >
        <div class="relative" [style.width.px]="layout().width" [style.height.px]="layout().height">
          @for (page of mounted(); track studio.layoutVersion() + ':' + page.index) {
            <vl-page-view
              [page]="page"
              [style.left.px]="layout().lefts[page.index]"
              [style.top.px]="layout().tops[page.index]"
              [style.width.px]="layout().widths[page.index]"
              [style.height.px]="layout().heights[page.index]"
            />
          }
        </div>
      </div>

      @if (studio.findOpen()) {
        <vl-find-bar class="absolute right-4 top-3 z-40 max-w-[calc(100%-2rem)]" />
      }

      <div class="absolute left-1/2 top-3 z-30 flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-col items-center gap-2">
        <!-- A scan: its words cannot be selected or found until they are read -->
        @if (studio.pictures().length > 0 && !studio.picturesDismissed() && !studio.recognising() && !studio.findOpen()) {
          <div
            class="flex max-w-full items-center gap-2 rounded-2xl border border-line bg-surface px-3 py-1.5 text-xs text-ink-soft shadow-lg"
            role="status"
          >
            <vl-icon name="document_scanner" [size]="16" class="text-accent" />
            <span>{{ studio.pictures().length === 1 ? '1 page is a picture' : studio.pictures().length + ' pages are pictures' }} of text, and cannot be searched.</span>
            <button type="button" id="btn-read-scan" class="vl-btn-primary whitespace-nowrap py-1 text-xs" [disabled]="studio.busy()" (click)="studio.readPictures()">
              Recognise text
            </button>
            <button type="button" class="vl-icon-btn h-6 w-6" (click)="studio.picturesDismissed.set(true)" aria-label="Dismiss" title="Dismiss">
              <vl-icon name="close" [size]="14" />
            </button>
          </div>
        }

        <!-- Words lying on their side, or upside down -->
        @if (studio.turned().length > 0 && !studio.turnedDismissed() && !studio.recognising() && !studio.findOpen()) {
          <div class="flex max-w-full items-center gap-2 rounded-2xl border border-line bg-surface px-3 py-1.5 text-xs text-ink-soft shadow-lg" role="status">
            <vl-icon name="rotate_right" [size]="16" class="text-accent" />
            <span>{{ studio.turned().length === 1 ? 'Page ' + (studio.turned()[0].pageIndex + 1) + ' is' : studio.turned().length + ' pages are' }} not the right way up.</span>
            <button type="button" id="btn-turn-upright" class="vl-btn-primary whitespace-nowrap py-1 text-xs" [disabled]="studio.busy()" (click)="studio.turnUpright()">
              Turn upright
            </button>
            <button type="button" class="vl-icon-btn h-6 w-6" (click)="studio.turnedDismissed.set(true)" aria-label="Dismiss" title="Dismiss">
              <vl-icon name="close" [size]="14" />
            </button>
          </div>
        }
      </div>

      <!-- Quiet floating pager and zoom -->
      <div
        class="absolute bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line/70 bg-surface/95 px-2.5 py-1 text-xs text-ink shadow-lg backdrop-blur"
      >
        <button
          type="button"
          class="vl-icon-btn h-7 w-7"
          [disabled]="!studio.canStep(-1)"
          (click)="studio.stepPage(-1)"
          title="Previous page"
          aria-label="Previous page"
        >
          <vl-icon name="chevron_left" [size]="16" />
        </button>
        <span class="flex items-center gap-1 whitespace-nowrap font-medium text-ink-soft">
          <input
            #pageBox
            id="page-number"
            type="text"
            inputmode="numeric"
            class="w-9 rounded-full border border-transparent bg-canvas px-1 py-0.5 text-center text-xs text-ink focus:border-accent focus:outline-none"
            aria-label="Page number"
            title="Type a page number"
            [value]="studio.activePageIndex() + 1"
            (focus)="pageBox.select()"
            (keydown.enter)="pageBox.blur()"
            (change)="goToTyped(pageBox)"
          />
          / {{ studio.pages().length }}
        </span>
        <button
          type="button"
          class="vl-icon-btn h-7 w-7"
          [disabled]="!studio.canStep(1)"
          (click)="studio.stepPage(1)"
          title="Next page"
          aria-label="Next page"
        >
          <vl-icon name="chevron_right" [size]="16" />
        </button>

        @if (studio.fullScreen()) {
          <span class="mx-1 h-4 w-px bg-line"></span>
          <button type="button" class="vl-icon-btn h-7 w-7" (click)="studio.zoomer?.(1 / 1.15)" title="Zoom out (Ctrl+-)" aria-label="Zoom out">
            <vl-icon name="zoom_out" [size]="16" />
          </button>
          <button type="button" class="vl-icon-btn h-7 w-7" (click)="studio.zoomer?.(1.15)" title="Zoom in (Ctrl++)" aria-label="Zoom in">
            <vl-icon name="zoom_in" [size]="16" />
          </button>
          <button type="button" class="vl-icon-btn h-7 w-7" (click)="studio.fullScreen.set(false)" title="Leave full screen (Esc)" aria-label="Leave full screen">
            <vl-icon name="fullscreen_exit" [size]="16" />
          </button>
        }
      </div>
    </div>
  `
})
export class PdfCanvasComponent {
  protected readonly studio = inject(PdfStudioService);
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');

  private readonly viewport = signal({ width: 0, height: 0 });
  private readonly scrollTop = signal(0);
  /** The pages a selection runs over stay, or scrolling on would lose part of it. */
  private readonly selected = signal<readonly [number, number] | null>(null, { equal: (a, b) => a?.[0] === b?.[0] && a?.[1] === b?.[1] });

  private anchor: Anchor = { pageIndex: untracked(this.studio.activePageIndex), x: 0, y: -20, atX: 0, atY: 0 };
  /** The last destination gone to. One from before this view opened is not gone to again. */
  private reached: PagePlace | null = untracked(this.studio.destination);
  /** Where this component itself last scrolled to, to tell its scrolling from the reader's. */
  private placedAt: number | null = null;

  private readonly margin = computed(() => (this.viewport().width < 640 ? 10 : 24));

  protected readonly layout = computed<PageLayout>(() =>
    layOutPages(this.studio.pages(), this.studio.zoom(), this.viewport().width, this.margin(), this.studio.view())
  );

  private readonly near = computed(
    () => {
      const layout = this.layout();
      const { height } = this.viewport();
      const top = this.scrollTop();
      const view = this.studio.view();
      // To the end of the last row.
      const last = firstOfRow(rowOf(pageAt(layout, top + height * 1.75), view) + 1, view) - 1;
      return [pageAt(layout, top - height * 0.75), last] as const;
    },
    { equal: (a, b) => a[0] === b[0] && a[1] === b[1] }
  );

  protected readonly mounted = computed(() => {
    const [first, last] = this.near();
    const selected = this.selected();
    return this.studio
      .pages()
      .filter(({ index }) => (index >= first && index <= last) || (selected && index >= selected[0] && index <= selected[1]));
  });

  constructor() {
    const destroyed = inject(DestroyRef);
    this.studio.zoomer = (factor) => this.zoomBy(factor);
    destroyed.onDestroy(() => (this.studio.zoomer = null));
    afterNextRender(() => {
      const el = this.scroller().nativeElement;
      const observer = new ResizeObserver(() => this.viewport.set({ width: el.clientWidth, height: el.clientHeight }));
      observer.observe(el);
      const stopSteadying = steadySelection(el);
      const onSelection = () => {
        this.selected.set(selectedPages(el));
        this.studio.textSelection.set(selectedSpans(el));
      };
      document.addEventListener('selectionchange', onSelection);
      // With a mouse or pen, words are marked up, commented on or redacted as soon as they are let go. A finger first adjusts the selection's handles.
      const onRelease = (event: PointerEvent) => {
        if (event.pointerType === 'touch' || !dragged) return;
        dragged = false;
        window.setTimeout(() => {
          this.studio.textSelection.set(selectedSpans(el));
          void this.studio.useSelection();
        });
      };
      let dragged = false;
      el.addEventListener('pointerdown', (event) => (dragged = !!(event.target as Element).closest('.vl-text-layer')));
      document.addEventListener('pointerup', onRelease);
      destroyed.onDestroy(() => {
        observer.disconnect();
        stopSteadying();
        document.removeEventListener('selectionchange', onSelection);
        document.removeEventListener('pointerup', onRelease);
      });
      el.focus({ preventScroll: true });
    });

    // Follows the window for as long as the reader has not chosen a zoom.
    effect(() => {
      const fit = this.studio.fit();
      const { width, height } = this.viewport();
      this.studio.layoutVersion();
      const margin = this.margin();
      const page = untracked(this.studio.activePage);
      const view = this.studio.view();
      if (!fit || !page || width === 0) return;
      const rows = rowSizes(untracked(this.studio.pages), view);
      const row = rows[rowOf(page.index, view)];
      const room = width - 2 * margin - (view === 'column' ? 0 : PAGE_GAP);
      const across = room / row.width;
      const zoom = fit === 'width' ? across : fit === 'page' ? Math.min(across, (height - 32) / row.height) : openingZoom(row, rows, room);
      this.studio.applyZoom(Math.floor(zoom * 100) / 100);
    });

    // Text being written belongs to its page and tool.
    effect(() => {
      this.studio.layoutVersion();
      this.studio.activeTool();
      this.studio.textDraft.set(null);
      this.studio.noteDraft.set(null);
    });

    // Once the column has its new size, goes where it was asked to, or keeps its place.
    afterRenderEffect(() => {
      const layout = this.layout();
      const destination = this.studio.destination();
      untracked(() => {
        if (destination && destination !== this.reached) {
          this.reached = destination;
          this.goTo(destination, layout);
        } else {
          this.keepPlace(layout);
        }
      });
    });
  }

  private goTo(place: PagePlace, layout: PageLayout): void {
    const el = this.scroller().nativeElement;
    const left = layout.lefts[place.pageIndex];
    const top = layout.tops[place.pageIndex];
    let scrollTop = Math.max(0, top + place.y * layout.zoom - 12);
    let scrollLeft = el.scrollLeft;
    if (place.reveal) {
      // Something to show, such as a match: the page moves only if it is out of sight, and then clear of the edges.
      const [x0, y0, x1, y1] = place.reveal.map((v) => v * layout.zoom);
      const seen = top + y0 >= el.scrollTop + 60 && top + y1 <= el.scrollTop + el.clientHeight - 60;
      scrollTop = seen ? el.scrollTop : Math.max(0, top + y0 - el.clientHeight * 0.3);
      if (left + x0 < el.scrollLeft || left + x1 > el.scrollLeft + el.clientWidth) scrollLeft = left + x0 - el.clientWidth * 0.3;
    }
    this.scrollTo(scrollLeft, scrollTop);
    this.anchor = this.pointAt(0, 0);
    this.notePlace();
  }

  private keepPlace(layout: PageLayout): void {
    const a = this.anchor;
    const pageIndex = Math.min(a.pageIndex, layout.tops.length - 1);
    if (pageIndex < 0) return;
    const left = layout.lefts[pageIndex];
    this.scrollTo(left + a.x * layout.zoom - a.atX, layout.tops[pageIndex] + a.y * layout.zoom - a.atY);
  }

  private scrollTo(left: number, top: number): void {
    const el = this.scroller().nativeElement;
    el.scrollLeft = left;
    el.scrollTop = top;
    this.placedAt = el.scrollTop;
    this.scrollTop.set(el.scrollTop);
  }

  /** What part of which page is at a point of the window. */
  private pointAt(atX: number, atY: number): Anchor {
    const el = this.scroller().nativeElement;
    const layout = this.layout();
    const pageIndex = pageAt(layout, el.scrollTop + atY);
    const left = layout.lefts[pageIndex];
    return {
      pageIndex,
      x: (el.scrollLeft + atX - left) / layout.zoom,
      y: (el.scrollTop + atY - layout.tops[pageIndex]) / layout.zoom,
      atX,
      atY
    };
  }

  protected onScroll(): void {
    const el = this.scroller().nativeElement;
    this.scrollTop.set(el.scrollTop);
    // Going to the last, short page does not bring it to the top, yet it is the page that was asked for.
    if (this.placedAt !== null && Math.abs(el.scrollTop - this.placedAt) < 2) return;
    this.placedAt = null;
    this.anchor = this.pointAt(0, 0);
    this.notePlace();
    this.studio.activePageIndex.set(pageAt(this.layout(), el.scrollTop + el.clientHeight * 0.4));
  }

  /** So that the file opens here again, if another is looked at meanwhile. */
  private notePlace(): void {
    const { pageIndex, y } = this.anchor;
    this.studio.reading = { pageIndex, y: y + 12 / this.layout().zoom };
  }

  /** Where the page was taken hold of. A finger moves it anyway. */
  private grip: { x: number; y: number; left: number; top: number; moving: boolean } | null = null;

  protected startPan(event: PointerEvent): void {
    if (this.studio.activeTool() !== 'pan' || event.button !== 0 || event.pointerType === 'touch') return;
    const el = this.scroller().nativeElement;
    this.grip = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moving: false };
  }

  protected pan(event: PointerEvent): void {
    const grip = this.grip;
    if (!grip) return;
    const el = this.scroller().nativeElement;
    const [dx, dy] = [event.clientX - grip.x, event.clientY - grip.y];
    // A click with an unsteady hand is still a click, on a link for one.
    if (!grip.moving && Math.hypot(dx, dy) < 4) return;
    if (!grip.moving) {
      grip.moving = true;
      el.setPointerCapture(event.pointerId);
      el.classList.add('vl-panning');
    }
    el.scrollLeft = grip.left - dx;
    el.scrollTop = grip.top - dy;
  }

  protected endPan(): void {
    this.grip = null;
    this.scroller().nativeElement.classList.remove('vl-panning');
  }

  protected onWheel(event: WheelEvent): void {
    // Also how a pinch on a trackpad arrives.
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    const box = this.scroller().nativeElement.getBoundingClientRect();
    const by = Math.max(-25, Math.min(25, event.deltaY));
    this.zoomBy(Math.exp(-by * 0.01), event.clientX - box.left, event.clientY - box.top);
  }

  /** Zooms about a point of the window, or its middle. */
  protected zoomBy(factor: number, atX = this.viewport().width / 2, atY = this.viewport().height / 2): void {
    this.anchor = this.pointAt(atX, atY);
    this.studio.setZoom(this.studio.zoom() * factor);
  }

  protected goToTyped(box: HTMLInputElement): void {
    const wanted = Number.parseInt(box.value, 10);
    if (Number.isFinite(wanted)) {
      this.studio.selectPage(Math.max(1, Math.min(this.studio.pages().length, wanted)) - 1);
    }
    box.value = String(this.studio.activePageIndex() + 1);
  }

  @HostListener('window:keydown', ['$event'])
  protected onKey(event: KeyboardEvent): void {
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, select, dialog, [contenteditable]')) return;
    if (event.altKey) return;

    if (event.ctrlKey || event.metaKey) {
      if (event.key === '+' || event.key === '=') this.zoomBy(1.15);
      else if (event.key === '-') this.zoomBy(1 / 1.15);
      else if (event.key === '0') this.studio.fit.set('auto');
      else if (event.key.toLowerCase() === 'a') this.selectPageText();
      else return;
      event.preventDefault();
      return;
    }

    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const step = arrows[event.key];
    if (step && this.studio.nudge(step[0] * (event.shiftKey ? 10 : 1), step[1] * (event.shiftKey ? 10 : 1))) {
      event.preventDefault();
      return;
    }

    const el = this.scroller().nativeElement;
    const sideways = el.scrollWidth > el.clientWidth + 1;
    const screenful = el.clientHeight * 0.9;
    // Space and Enter press a button, wherever it is; everything else reads on.
    const onControl = !!target.closest('button, a');
    if (event.key === 'ArrowLeft' && !sideways && !event.shiftKey) this.studio.stepPage(-1);
    else if (event.key === 'ArrowRight' && !sideways && !event.shiftKey) this.studio.stepPage(1);
    else if (event.shiftKey && event.key !== ' ') return;
    else if (event.key === 'Home') el.scrollTo({ top: 0 });
    else if (event.key === 'End') el.scrollTo({ top: el.scrollHeight });
    else if (event.key === 'PageDown') el.scrollBy({ top: screenful });
    else if (event.key === 'PageUp') el.scrollBy({ top: -screenful });
    else if (event.key === 'ArrowDown') el.scrollBy({ top: 60 });
    else if (event.key === 'ArrowUp') el.scrollBy({ top: -60 });
    else if (event.key === ' ' && !onControl) el.scrollBy({ top: event.shiftKey ? -screenful : screenful });
    else return;
    event.preventDefault();
  }

  /** Select all takes the page being read, not the few pages that happen to be drawn. */
  private selectPageText(): void {
    const layer = this.scroller().nativeElement.querySelector(`[data-page="${this.studio.activePageIndex()}"] .vl-text-layer`);
    if (layer) document.getSelection()?.selectAllChildren(layer);
  }
}

function selectedPages(scroller: HTMLElement): readonly [number, number] | null {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed) return null;
  const pageOf = (node: Node | null): number | null => {
    const page = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-page]');
    return page && scroller.contains(page) ? Number(page.dataset['page']) : null;
  };
  const a = pageOf(selection.anchorNode);
  const b = pageOf(selection.focusNode);
  if (a === null && b === null) return null;
  return [Math.min(a ?? b!, b ?? a!), Math.max(a ?? b!, b ?? a!)];
}
