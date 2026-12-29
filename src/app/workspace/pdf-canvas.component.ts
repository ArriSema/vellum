import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PageTextLine, PdfFontFamily, PdfRect, RedactionMark, SearchMatch, TextEditItem } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';

interface ActiveTextDraft {
  editingId?: string;
  kind: 'add' | 'replace';
  originalRect?: PdfRect;
  rect: PdfRect;
  text: string;
  font: PdfFontFamily;
  fontSize: number;
  colorHex: string;
}

@Component({
  selector: 'vl-pdf-canvas',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="relative flex h-full w-full flex-col overflow-hidden bg-canvas/55">
      <!-- Scrollable page stage -->
      <div class="flex flex-1 items-start overflow-auto px-6 pb-20 pt-6">
        @if (studio.activePage(); as page) {
          <div
            #pageFrame
            class="relative mx-auto flex-none select-none bg-white shadow-lg ring-1 ring-line/70 transition-[width,height] duration-150"
            [style.width.px]="displayWidth()"
            [style.height.px]="displayHeight()"
            [class.cursor-crosshair]="studio.activeTool() === 'blackout' || studio.activeTool() === 'erase'"
            [class.cursor-text]="studio.activeTool() === 'text'"
            (pointerdown)="onStagePointerDown($event)"
            (pointermove)="onStagePointerMove($event)"
            (pointerup)="onStagePointerUp($event)"
            (pointercancel)="dragStart = null; dragRect.set(null)"
          >
            <!-- Rendered MuPDF page bitmap -->
            @if (studio.activePageImageUrl(); as imgUrl) {
              <img
                [src]="imgUrl"
                [alt]="'Page ' + (page.index + 1)"
                class="pointer-events-none block h-full w-full select-none"
                draggable="false"
              />
            } @else {
              <div class="flex h-full w-full items-center justify-center text-sm text-ink-faint">
                Rendering page…
              </div>
            }

            <!-- Detected image blocks outline in blackout/erase modes so users see strippable images -->
            @if (studio.activeTool() === 'blackout' || studio.activeTool() === 'erase') {
              @for (img of studio.activePageStructure()?.images ?? []; track $index) {
                <div
                  class="pointer-events-none absolute border border-dashed border-accent/45 bg-accent/[0.04]"
                  [style.left.%]="toLeftPct(img.rect)"
                  [style.top.%]="toTopPct(img.rect)"
                  [style.width.%]="toWidthPct(img.rect)"
                  [style.height.%]="toHeightPct(img.rect)"
                >
                  <span class="absolute -top-4 left-0 rounded bg-accent px-1 text-[0.6875rem] font-medium leading-4 text-on-accent">
                    Image
                  </span>
                </div>
              }
            }

            <!-- Existing clickable text lines in Edit Text mode -->
            @if (studio.activeTool() === 'text') {
              @for (line of studio.activePageStructure()?.lines ?? []; track line.id) {
                <button
                  type="button"
                  class="absolute rounded-sm border border-transparent bg-accent/[0.05] text-left transition-colors hover:border-accent hover:bg-accent/15"
                  [style.left.%]="toLeftPct(line.rect)"
                  [style.top.%]="toTopPct(line.rect)"
                  [style.width.%]="toWidthPct(line.rect)"
                  [style.height.%]="toHeightPct(line.rect)"
                  (pointerdown)="$event.stopPropagation()"
                  (click)="openLineEditor(line, $event)"
                  [title]="'Click to edit: ' + line.text"
                ></button>
              }
            }

            <!-- Search match highlights -->
            @for (match of studio.activePageSearchMatches(); track match.id) {
              <button
                type="button"
                class="absolute rounded-sm border border-warn bg-warn/25 transition-colors hover:bg-warn/40"
                [style.left.%]="toLeftPct(match.rect)"
                [style.top.%]="toTopPct(match.rect)"
                [style.width.%]="toWidthPct(match.rect)"
                [style.height.%]="toHeightPct(match.rect)"
                (pointerdown)="$event.stopPropagation()"
                (click)="stageSingleMatch(match, $event)"
                [title]="'Click to stage redaction for: ' + match.text"
              ></button>
            }

            <!-- Staged Redaction Marks (Blackout & Erase) -->
            @for (mark of studio.activePageRedactions(); track mark.id) {
              <div
                class="group absolute flex items-center justify-center rounded-[2px] transition-shadow"
                [class]="
                  mark.mode === 'blackout'
                    ? 'border border-danger/80 vl-hatch-blackout text-white'
                    : 'border-2 border-dashed border-danger vl-hatch-erase text-danger'
                "
                [class.ring-2]="studio.selectedRedactionId() === mark.id"
                [class.ring-accent]="studio.selectedRedactionId() === mark.id"
                [style.left.%]="toLeftPct(mark.rect)"
                [style.top.%]="toTopPct(mark.rect)"
                [style.width.%]="toWidthPct(mark.rect)"
                [style.height.%]="toHeightPct(mark.rect)"
                [style.background-color]="mark.mode === 'blackout' && mark.colorHex !== '#000000' ? mark.colorHex : null"
                (pointerdown)="$event.stopPropagation()"
                (click)="studio.selectedRedactionId.set(mark.id)"
              >
                @if (mark.mode === 'blackout' && mark.label) {
                  <span class="truncate px-1 font-sans text-[0.6875rem] font-bold uppercase tracking-wider text-white drop-shadow">
                    {{ mark.label }}
                  </span>
                } @else if (mark.mode === 'erase') {
                  <span class="truncate rounded bg-white/90 px-1 text-[0.6875rem] font-bold uppercase tracking-wider text-danger">
                    Erase
                  </span>
                }

                <!-- Floating quick controls on hover / selection -->
                <div
                  class="absolute -top-8 right-0 z-20 hidden items-center gap-1 rounded-full border border-line bg-surface px-1.5 py-0.5 text-xs text-ink shadow-md group-hover:flex"
                  [class.!flex]="studio.selectedRedactionId() === mark.id"
                >
                  <button
                    type="button"
                    class="rounded-full px-1.5 py-0.5 text-[0.6875rem] font-semibold text-ink-soft hover:bg-ink/10 hover:text-ink"
                    (click)="toggleMarkMode(mark, $event)"
                    [title]="mark.mode === 'blackout' ? 'Switch to Erase' : 'Switch to Blackout'"
                  >
                    {{ mark.mode === 'blackout' ? 'Erase' : 'Blackout' }}
                  </button>
                  <button
                    type="button"
                    class="rounded-full p-0.5 text-ink-faint hover:bg-danger-soft hover:text-danger"
                    (click)="removeMark(mark.id, $event)"
                    aria-label="Remove staged redaction"
                  >
                    <vl-icon name="close" [size]="14" />
                  </button>
                </div>
              </div>
            }

            <!-- Staged Text Edits Preview -->
            @for (edit of studio.activePageTextEdits(); track edit.id) {
              <div
                class="group absolute rounded border border-dashed border-accent bg-white/95 px-1 py-0.5 shadow-sm"
                [class.ring-2]="studio.selectedTextEditId() === edit.id"
                [class.ring-accent]="studio.selectedTextEditId() === edit.id"
                [style.left.%]="toLeftPct(edit.rect)"
                [style.top.%]="toTopPct(edit.rect)"
                [style.min-width.%]="toWidthPct(edit.rect)"
                [style.min-height.%]="toHeightPct(edit.rect)"
                (pointerdown)="$event.stopPropagation()"
                (click)="openExistingTextEdit(edit, $event)"
              >
                <span
                  class="block whitespace-pre-wrap leading-tight"
                  [style.color]="edit.colorHex"
                  [style.font-size.px]="edit.fontSize * studio.zoom()"
                  [style.font-family]="cssFontFamily(edit.font)"
                >
                  {{ edit.text }}
                </span>

                <button
                  type="button"
                  class="absolute -right-2 -top-2 hidden h-5 w-5 items-center justify-center rounded-full bg-danger text-surface shadow group-hover:flex"
                  (click)="removeTextEdit(edit.id, $event)"
                  aria-label="Remove staged text edit"
                >
                  <vl-icon name="close" [size]="14" />
                </button>
              </div>
            }

            <!-- Active live drag rectangle -->
            @if (dragRect(); as dr) {
              <div
                class="pointer-events-none absolute rounded-[2px]"
                [class]="
                  studio.activeTool() === 'blackout'
                    ? 'border-2 border-danger bg-ink/60'
                    : 'border-2 border-dashed border-danger bg-white/75'
                "
                [style.left.%]="toLeftPct(dr)"
                [style.top.%]="toTopPct(dr)"
                [style.width.%]="toWidthPct(dr)"
                [style.height.%]="toHeightPct(dr)"
              ></div>
            }

            <!-- Inline floating Text Editor popover -->
            @if (textDraft(); as draft) {
              <div
                class="absolute z-30 w-80 max-w-[92%] rounded-2xl border border-line bg-surface p-3 shadow-xl"
                [style.left.%]="Math.min(55, Math.max(2, toLeftPct(draft.rect)))"
                [style.top.%]="Math.min(72, Math.max(2, toTopPct(draft.rect)))"
                (pointerdown)="$event.stopPropagation()"
                (click)="$event.stopPropagation()"
              >
                <div class="mb-2 flex items-center justify-between">
                  <span class="vl-eyebrow text-accent">
                    {{ draft.kind === 'replace' ? 'Edit text' : 'Add text' }}
                  </span>
                  <button type="button" class="vl-icon-btn h-6 w-6" (click)="textDraft.set(null)" aria-label="Close">
                    <vl-icon name="close" [size]="16" />
                  </button>
                </div>

                <textarea
                  rows="2"
                  class="vl-input mb-2 resize-none text-sm"
                  placeholder="Enter replacement or new text…"
                  [ngModel]="draft.text"
                  (ngModelChange)="updateDraftText($event)"
                  (keydown.meta.enter)="commitTextDraft()"
                  (keydown.control.enter)="commitTextDraft()"
                  autofocus
                ></textarea>

                <div class="mb-3 flex items-center gap-2 text-xs">
                  <select
                    class="rounded-full border border-line bg-canvas px-2 py-1 text-xs text-ink"
                    [ngModel]="draft.font"
                    (ngModelChange)="updateDraftFont($event)"
                  >
                    <option value="Helv">Helvetica</option>
                    <option value="TiRo">Times</option>
                    <option value="Cour">Courier</option>
                  </select>
                  <input
                    type="number"
                    min="6"
                    max="72"
                    class="w-14 rounded-full border border-line bg-canvas px-2 py-1 text-center text-xs text-ink"
                    [ngModel]="draft.fontSize"
                    (ngModelChange)="updateDraftSize(+$event || 12)"
                  />
                  <input
                    type="color"
                    class="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                    [ngModel]="draft.colorHex"
                    (ngModelChange)="updateDraftColor($event)"
                  />
                </div>

                <div class="flex items-center justify-end gap-1.5">
                  <button type="button" class="vl-btn py-1 text-xs" (click)="textDraft.set(null)">Cancel</button>
                  <button
                    type="button"
                    class="vl-btn-primary py-1 text-xs"
                    [disabled]="!draft.text.trim()"
                    (click)="commitTextDraft()"
                  >
                    <vl-icon name="check" [size]="16" />
                    <span>Stage</span>
                  </button>
                </div>
              </div>
            }
          </div>
        }
      </div>

      <!-- Quiet bottom floating pager + zoom pill -->
      @if (studio.hasDocument()) {
        <div
          class="pointer-events-auto absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full border border-line/70 bg-surface/95 px-2.5 py-1 text-xs text-ink shadow-lg backdrop-blur"
        >
          <button
            type="button"
            class="vl-icon-btn h-7 w-7"
            [disabled]="studio.activePageIndex() <= 0"
            (click)="studio.selectPage(studio.activePageIndex() - 1)"
            title="Previous page"
            aria-label="Previous page"
          >
            <vl-icon name="chevron_left" [size]="16" />
          </button>
          <span class="min-w-[4.5rem] text-center font-medium text-ink-soft">
            {{ studio.activePageIndex() + 1 }} / {{ studio.pages().length }}
          </span>
          <button
            type="button"
            class="vl-icon-btn h-7 w-7"
            [disabled]="studio.activePageIndex() >= studio.pages().length - 1"
            (click)="studio.selectPage(studio.activePageIndex() + 1)"
            title="Next page"
            aria-label="Next page"
          >
            <vl-icon name="chevron_right" [size]="16" />
          </button>

          <span class="mx-1 h-4 w-px bg-line"></span>

          <button
            type="button"
            class="vl-icon-btn h-7 w-7"
            (click)="studio.setZoom(studio.zoom() - 0.15)"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <vl-icon name="zoom_out" [size]="16" />
          </button>
          <span class="min-w-[2.75rem] text-center font-mono text-[0.75rem] text-ink-soft">
            {{ zoomPct() }}%
          </span>
          <button
            type="button"
            class="vl-icon-btn h-7 w-7"
            (click)="studio.setZoom(studio.zoom() + 0.15)"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <vl-icon name="zoom_in" [size]="16" />
          </button>
          <button
            type="button"
            class="vl-icon-btn h-7 w-7"
            (click)="studio.setZoom(1.2)"
            title="Reset zoom"
            aria-label="Reset zoom"
          >
            <vl-icon name="fit_screen" [size]="16" />
          </button>
        </div>
      }
    </div>
  `
})
export class PdfCanvasComponent {
  protected readonly studio = inject(PdfStudioService);
  protected readonly Math = Math;

  /** Which page is on screen and how it lies. Applying changes leaves it as it was, and so leaves a draft open. */
  private readonly pageInView = computed(
    () => `${this.studio.activePageIndex()} of ${this.studio.pages().length}, ${this.studio.activePage()?.rotation}`
  );

  constructor() {
    // A draft belongs to the page and tool it was started with: carried to another page, it would replace the wrong words.
    effect(() => {
      this.pageInView();
      this.studio.activeTool();
      this.textDraft.set(null);
      this.dragStart = null;
      this.dragRect.set(null);
    });
  }

  private readonly pageFrame = viewChild<ElementRef<HTMLDivElement>>('pageFrame');

  protected dragStart: [number, number] | null = null;
  protected readonly dragRect = signal<PdfRect | null>(null);
  protected readonly textDraft = signal<ActiveTextDraft | null>(null);

  protected readonly displayWidth = computed(() => {
    const p = this.studio.activePage();
    return p ? Math.round(p.width * this.studio.zoom()) : 612;
  });

  protected readonly displayHeight = computed(() => {
    const p = this.studio.activePage();
    return p ? Math.round(p.height * this.studio.zoom()) : 792;
  });

  protected readonly zoomPct = computed(() => Math.round(this.studio.zoom() * 100));

  protected toLeftPct(r: PdfRect): number {
    const w = this.studio.activePage()?.width || 1;
    return (Math.min(r[0], r[2]) / w) * 100;
  }

  protected toTopPct(r: PdfRect): number {
    const h = this.studio.activePage()?.height || 1;
    return (Math.min(r[1], r[3]) / h) * 100;
  }

  protected toWidthPct(r: PdfRect): number {
    const w = this.studio.activePage()?.width || 1;
    return (Math.abs(r[2] - r[0]) / w) * 100;
  }

  protected toHeightPct(r: PdfRect): number {
    const h = this.studio.activePage()?.height || 1;
    return (Math.abs(r[3] - r[1]) / h) * 100;
  }

  protected cssFontFamily(font: PdfFontFamily): string {
    switch (font) {
      case 'TiRo':
        return 'Georgia, "Times New Roman", serif';
      case 'Cour':
        return '"JetBrains Mono", ui-monospace, monospace';
      default:
        return '"Public Sans", Helvetica, Arial, sans-serif';
    }
  }

  protected onStagePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.studio.busy()) return;
    const tool = this.studio.activeTool();
    const pt = this.clientToPdfPoint(event);
    if (!pt) return;

    this.studio.selectedRedactionId.set(null);
    this.studio.selectedTextEditId.set(null);

    if (tool === 'blackout' || tool === 'erase') {
      this.textDraft.set(null);
      this.dragStart = pt;
      this.dragRect.set([pt[0], pt[1], pt[0], pt[1]]);
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      return;
    }

    if (tool === 'text') {
      const page = this.studio.activePage();
      const maxX = page ? page.width - 16 : 580;
      const maxY = page ? page.height - 20 : 760;
      const fontSize = this.studio.activeTextSize();
      const x = Math.min(pt[0], maxX - 60);
      const y = Math.min(pt[1], maxY - fontSize);
      this.textDraft.set({
        kind: 'add',
        rect: [x, y, Math.min(maxX, x + 220), y + fontSize * 1.6],
        text: '',
        font: this.studio.activeTextFont(),
        fontSize,
        colorHex: this.studio.activeTextColor()
      });
    }
  }

  protected onStagePointerMove(event: PointerEvent): void {
    if (!this.dragStart) return;
    const pt = this.clientToPdfPoint(event);
    if (!pt) return;
    this.dragRect.set([
      Math.min(this.dragStart[0], pt[0]),
      Math.min(this.dragStart[1], pt[1]),
      Math.max(this.dragStart[0], pt[0]),
      Math.max(this.dragStart[1], pt[1])
    ]);
  }

  protected onStagePointerUp(event: PointerEvent): void {
    if (!this.dragStart) return;
    const rect = this.dragRect();
    this.dragStart = null;
    this.dragRect.set(null);
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    if (!rect) return;
    if (rect[2] - rect[0] < 5 || rect[3] - rect[1] < 5) return;
    const mode = this.studio.activeTool() === 'erase' ? 'erase' : 'blackout';
    this.studio.addRedaction(rect, mode, { source: 'manual' });
  }

  protected openLineEditor(line: PageTextLine, event: MouseEvent): void {
    event.stopPropagation();
    const mappedFont: PdfFontFamily = /cour|mono/i.test(line.fontName)
      ? 'Cour'
      : /time|serif/i.test(line.fontName)
        ? 'TiRo'
        : 'Helv';
    const pad = 1.5;
    const expanded: PdfRect = [
      Math.max(0, line.rect[0] - pad),
      Math.max(0, line.rect[1] - pad),
      line.rect[2] + pad,
      line.rect[3] + pad
    ];
    this.textDraft.set({
      kind: 'replace',
      originalRect: expanded,
      rect: [line.rect[0], line.rect[1], Math.max(line.rect[2] + 40, line.rect[0] + 180), line.rect[3] + 6],
      text: line.text.trim(),
      font: mappedFont,
      fontSize: Math.max(8, Math.min(48, Math.round(line.fontSize))),
      colorHex: line.colorHex
    });
  }

  protected openExistingTextEdit(edit: TextEditItem, event: MouseEvent): void {
    event.stopPropagation();
    this.studio.selectedTextEditId.set(edit.id);
    this.textDraft.set({
      editingId: edit.id,
      kind: edit.kind,
      originalRect: edit.originalRect,
      rect: edit.rect,
      text: edit.text,
      font: edit.font,
      fontSize: edit.fontSize,
      colorHex: edit.colorHex
    });
  }

  protected updateDraftText(text: string): void {
    this.textDraft.update((d) => (d ? { ...d, text } : null));
  }

  protected updateDraftFont(font: string): void {
    if (font !== 'Helv' && font !== 'TiRo' && font !== 'Cour') return;
    this.textDraft.update((d) => (d ? { ...d, font } : null));
  }

  protected updateDraftSize(fontSize: number): void {
    this.textDraft.update((d) => (d ? { ...d, fontSize } : null));
  }

  protected updateDraftColor(colorHex: string): void {
    this.textDraft.update((d) => (d ? { ...d, colorHex } : null));
  }

  protected commitTextDraft(): void {
    const draft = this.textDraft();
    if (!draft || !draft.text.trim()) return;
    if (draft.editingId) {
      this.studio.updateTextEdit(draft.editingId, {
        text: draft.text,
        font: draft.font,
        fontSize: draft.fontSize,
        colorHex: draft.colorHex
      });
    } else {
      this.studio.addTextEdit({
        pageIndex: this.studio.activePageIndex(),
        kind: draft.kind,
        originalRect: draft.originalRect,
        rect: draft.rect,
        text: draft.text,
        font: draft.font,
        fontSize: draft.fontSize,
        colorHex: draft.colorHex
      });
    }
    this.textDraft.set(null);
  }

  protected stageSingleMatch(match: SearchMatch, event: MouseEvent): void {
    event.stopPropagation();
    const mode = this.studio.activeTool() === 'erase' ? 'erase' : 'blackout';
    this.studio.stageMatchesForRedaction([match], mode);
  }

  protected toggleMarkMode(mark: RedactionMark, event: MouseEvent): void {
    event.stopPropagation();
    const nextMode = mark.mode === 'blackout' ? 'erase' : 'blackout';
    this.studio.updateRedaction(mark.id, {
      mode: nextMode,
      colorHex: nextMode === 'blackout' ? this.studio.blackoutColor() : '#FFFFFF',
      label: nextMode === 'blackout' ? this.studio.blackoutLabel() : ''
    });
  }

  protected removeMark(id: string, event: MouseEvent): void {
    event.stopPropagation();
    this.studio.removeRedaction(id);
  }

  protected removeTextEdit(id: string, event: MouseEvent): void {
    event.stopPropagation();
    this.studio.removeTextEdit(id);
  }

  private clientToPdfPoint(event: PointerEvent): [number, number] | null {
    const frame = this.pageFrame()?.nativeElement;
    const page = this.studio.activePage();
    if (!frame || !page) return null;
    const box = frame.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    const nx = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    const ny = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height));
    return [nx * page.width, ny * page.height];
  }
}
