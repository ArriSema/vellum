import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  MARKUP_COLORS,
  PageInfo,
  PageLink,
  PageStructure,
  PageTextLine,
  PdfFontFamily,
  PdfRect,
  RedactionMark,
  SearchMatch,
  SignatureItem,
  TextEditItem,
  ToolMode
} from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { PageImageComponent } from '../reader/page-image.component';
import { FormFieldComponent } from '../editor/form-field.component';
import { PageLoader } from '../reader/page-loader.service';
import { moved, resized } from '../editor/rects';
import { fillTextLayer } from '../reader/text-layer';
import { IconComponent } from '../ui/icon/icon.component';

/** The most pixels a page is drawn with: past this a closer look costs memory and shows nothing more. */
const MAX_PIXELS = 16e6;

type Corner = 'nw' | 'ne' | 'sw' | 'se';

const MARKUP_TOOLS: ToolMode[] = ['highlight', 'underline', 'strikeout', 'comment'];

/** One page: its picture, its words and links, and whatever is staged on it. */
@Component({
  selector: 'vl-page-view',
  standalone: true,
  imports: [FormFieldComponent, FormsModule, IconComponent, PageImageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'absolute block bg-white shadow-lg ring-1 ring-line/70',
    role: 'group',
    '[attr.aria-label]': "'Page ' + (page().index + 1)",
    '[attr.data-page]': 'page().index',
    '[class.select-none]': '!wordsSelectable()',
    '[class.cursor-crosshair]': "drawing() || studio.activeTool() === 'comment' || studio.activeTool() === 'sign'",
    '[class.cursor-text]': "studio.activeTool() === 'text'",
    '[style.touch-action]': "drawing() ? 'pinch-zoom' : null",
    '(pointerdown)': 'onStagePointerDown($event)',
    '(pointermove)': 'onStagePointerMove($event)',
    '(pointerup)': 'onStagePointerUp($event)',
    '(pointercancel)': 'cancelDrag(); held = null; live.set(null)',
    '(click)': 'onStageClick($event)'
  },
  template: `
    <vl-page-image
      class="pointer-events-none h-full w-full select-none"
      [pageIndex]="page().index"
      [scale]="pixelScale()"
      [urgent]="true"
    />

    @if (wordsSelectable()) {
      <div
        #textLayer
        class="vl-text-layer"
        [style.width.px]="page().width"
        [style.height.px]="page().height"
        [style.transform]="'scale(' + studio.zoom() + ')'"
      ></div>
    }

    @if (studio.activeTool() === 'select') {
      @for (link of structure()?.links ?? []; track $index) {
        @if (link.href) {
          <a
            class="absolute rounded-sm hover:bg-accent/15 focus-visible:bg-accent/15"
            [href]="link.href"
            target="_blank"
            rel="noopener noreferrer"
            [title]="link.href"
            [attr.aria-label]="link.href"
            [style.left.%]="toLeftPct(link.rect)"
            [style.top.%]="toTopPct(link.rect)"
            [style.width.%]="toWidthPct(link.rect)"
            [style.height.%]="toHeightPct(link.rect)"
          ></a>
        } @else {
          <button
            type="button"
            class="absolute rounded-sm hover:bg-accent/15 focus-visible:bg-accent/15"
            [title]="'Go to page ' + (link.target!.pageIndex + 1)"
            [attr.aria-label]="'Go to page ' + (link.target!.pageIndex + 1)"
            [style.left.%]="toLeftPct(link.rect)"
            [style.top.%]="toTopPct(link.rect)"
            [style.width.%]="toWidthPct(link.rect)"
            [style.height.%]="toHeightPct(link.rect)"
            (click)="follow(link)"
          ></button>
        }
      }

      @for (field of fields(); track field.index) {
        <vl-form-field
          [field]="field"
          [style.left.%]="toLeftPct(field.rect)"
          [style.top.%]="toTopPct(field.rect)"
          [style.width.%]="toWidthPct(field.rect)"
          [style.height.%]="toHeightPct(field.rect)"
        />
      }
    }

    <!-- Detected image blocks outline in blackout/erase modes so users see strippable images -->
    @if (studio.activeTool() === 'blackout' || studio.activeTool() === 'erase') {
      @for (img of structure()?.images ?? []; track $index) {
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
      @for (line of structure()?.lines ?? []; track line.id) {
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
    @for (match of matches(); track match.id) {
      @if (matchesStageable()) {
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
      } @else {
        <div
          class="pointer-events-none absolute rounded-sm mix-blend-multiply"
          [class]="match === studio.currentMatch() ? 'bg-amber-400 ring-2 ring-amber-500' : 'bg-amber-200'"
          [attr.data-current-match]="match === studio.currentMatch() ? '' : null"
          [style.left.%]="toLeftPct(match.rect)"
          [style.top.%]="toTopPct(match.rect)"
          [style.width.%]="toWidthPct(match.rect)"
          [style.height.%]="toHeightPct(match.rect)"
        ></div>
      }
    }

    <!-- Staged Redaction Marks (Blackout & Erase) -->
    @for (mark of marks(); track mark.id) {
      <div
        class="group absolute flex items-center justify-center rounded-[2px] transition-shadow"
        [class]="
          mark.mode === 'blackout'
            ? 'border border-danger/80 vl-hatch-blackout text-white'
            : 'border-2 border-dashed border-danger vl-hatch-erase text-danger'
        "
        [class.ring-2]="studio.selectedRedactionId() === mark.id"
        [class.ring-accent]="studio.selectedRedactionId() === mark.id"
        [class.vl-movable]="!mark.textRects?.length"
        [attr.data-staged]="mark.id"
        [style.left.%]="toLeftPct(now(mark))"
        [style.top.%]="toTopPct(now(mark))"
        [style.width.%]="toWidthPct(now(mark))"
        [style.height.%]="toHeightPct(now(mark))"
        [style.background-color]="mark.mode === 'blackout' && mark.colorHex !== '#000000' ? mark.colorHex : null"
        (pointerdown)="grab($event, 'mark', mark)"
        (click)="$event.stopPropagation()"
      >
        @if (studio.selectedRedactionId() === mark.id && !mark.textRects?.length) {
        @for (corner of corners; track corner) {
          <span
            class="vl-handle"
            [class]="'vl-handle--' + corner"
            (pointerdown)="grab($event, 'mark', mark, corner)"
          ></span>
        }
        }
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
    @for (edit of edits(); track edit.id) {
      <div
        class="group absolute rounded border border-dashed border-accent bg-white/95 px-1 py-0.5 shadow-sm"
        [class.ring-2]="studio.selectedTextEditId() === edit.id"
        [class.ring-accent]="studio.selectedTextEditId() === edit.id"
        [class.vl-movable]="true"
        [attr.data-staged]="edit.id"
        [style.left.%]="toLeftPct(now(edit))"
        [style.top.%]="toTopPct(now(edit))"
        [style.min-width.%]="toWidthPct(now(edit))"
        [style.min-height.%]="toHeightPct(now(edit))"
        (pointerdown)="grab($event, 'text', edit)"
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

    <!-- Signatures waiting to be drawn in -->
    @for (item of signatures(); track item.id) {
      <div
        class="vl-movable group absolute rounded border border-dashed border-accent"
        [class.ring-2]="studio.selectedSignatureId() === item.id"
        [class.ring-accent]="studio.selectedSignatureId() === item.id"
        [attr.data-staged]="item.id"
        [style.left.%]="toLeftPct(now(item))"
        [style.top.%]="toTopPct(now(item))"
        [style.width.%]="toWidthPct(now(item))"
        [style.height.%]="toHeightPct(now(item))"
        (pointerdown)="grab($event, 'signature', item)"
        (click)="$event.stopPropagation()"
      >
        <img [src]="item.url" alt="Signature" class="pointer-events-none h-full w-full" draggable="false" />
        <button
          type="button"
          class="absolute -top-8 right-0 hidden h-6 w-6 items-center justify-center rounded-full border border-line bg-surface text-ink-soft shadow-md hover:text-danger group-hover:flex"
          [class.!flex]="studio.selectedSignatureId() === item.id"
          (click)="studio.removeSignature(item.id)"
          aria-label="Remove signature"
        >
          <vl-icon name="close" [size]="14" />
        </button>
        @if (studio.selectedSignatureId() === item.id) {
        @for (corner of corners; track corner) {
          <span
            class="vl-handle"
            [class]="'vl-handle--' + corner"
            (pointerdown)="grab($event, 'signature', item, corner)"
          ></span>
        }
        }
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

    <!-- A comment, being read or written -->
    @if (note(); as note) {
      <form
        class="absolute z-30 w-72 max-w-[92%] rounded-2xl border border-line bg-surface p-3 shadow-xl"
        [style.left.%]="Math.min(55, Math.max(2, toLeftPct(note.rect)))"
        [style.top.%]="Math.min(75, toTopPct(note.rect) + toHeightPct(note.rect) + 1)"
        (pointerdown)="$event.stopPropagation()"
        (click)="$event.stopPropagation()"
        (submit)="$event.preventDefault(); studio.saveNote(note)"
        (keydown.escape)="$event.stopPropagation(); studio.noteDraft.set(null)"
      >
        <div class="mb-2 flex items-center justify-between">
          <span class="vl-eyebrow text-accent">Comment</span>
          <button type="button" class="vl-icon-btn h-6 w-6" (click)="studio.noteDraft.set(null)" aria-label="Close">
            <vl-icon name="close" [size]="16" />
          </button>
        </div>
        <textarea
          #noteBox
          id="note-text"
          rows="3"
          class="vl-input mb-2 resize-none text-sm"
          placeholder="Write a comment"
          aria-label="Comment"
          [value]="note.contents"
          (input)="changeNote({ contents: noteBox.value })"
          (keydown.meta.enter)="studio.saveNote(note)"
          (keydown.control.enter)="studio.saveNote(note)"
        ></textarea>
        <div class="flex items-center gap-1.5">
          @for (color of colors; track color.hex) {
            <button
              type="button"
              class="h-5 w-5 rounded-full border border-line"
              [style.background]="color.hex"
              [class.ring-2]="note.colorHex === color.hex"
              [class.ring-accent]="note.colorHex === color.hex"
              (click)="changeNote({ colorHex: color.hex })"
              [attr.aria-label]="color.name"
              [attr.aria-pressed]="note.colorHex === color.hex"
              [title]="color.name"
            ></button>
          }
          <span class="flex-1"></span>
          @if (note.index !== undefined) {
            <button
              type="button"
              class="vl-icon-btn h-7 w-7 hover:text-danger"
              (click)="studio.deleteNote({ pageIndex: note.pageIndex, index: note.index, type: note.type })"
              aria-label="Delete"
              title="Delete"
            >
              <vl-icon name="delete" [size]="16" />
            </button>
          }
          <button type="submit" class="vl-btn-primary py-1 text-xs">Save</button>
        </div>
      </form>
    }

    <!-- Inline floating Text Editor popover -->
    @if (draft(); as draft) {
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
          <button type="button" class="vl-icon-btn h-6 w-6" (click)="studio.textDraft.set(null)" aria-label="Close">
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
            aria-label="Font"
            [ngModel]="draft.original ? 'Original' : draft.font"
            (ngModelChange)="updateDraftFont($event)"
          >
            @if (draft.kind === 'replace') {
              <option value="Original">Document's own</option>
            }
            <option value="Helv">Helvetica</option>
            <option value="TiRo">Times</option>
            <option value="Cour">Courier</option>
          </select>
          <input
            type="number"
            min="4"
            max="144"
            step="any"
            aria-label="Size"
            class="w-16 rounded-full border border-line bg-canvas px-2 py-1 text-center text-xs text-ink"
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

        @if (draft.original && draft.missing) {
          <p class="mb-3 text-xs leading-5 text-ink-soft" role="status">
            {{ lacking(draft.missing) }} A look-alike will be used.
          </p>
        }

        <div class="flex items-center justify-end gap-1.5">
          <button type="button" class="vl-btn py-1 text-xs" (click)="studio.textDraft.set(null)">Cancel</button>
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
  `
})
export class PageViewComponent {
  readonly page = input.required<PageInfo>();

  protected readonly studio = inject(PdfStudioService);
  protected readonly Math = Math;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly textLayer = viewChild<ElementRef<HTMLElement>>('textLayer');

  protected readonly structure = signal<PageStructure | null>(null);
  protected dragStart: [number, number] | null = null;
  protected readonly dragRect = signal<PdfRect | null>(null);

  protected readonly drawing = computed(() => this.studio.activeTool() === 'blackout' || this.studio.activeTool() === 'erase');
  protected readonly wordsSelectable = computed(() => !this.drawing() && !['text', 'sign', 'comment'].includes(this.studio.activeTool()));
  protected readonly matchesStageable = computed(() => !this.studio.findOpen() && (this.drawing() || this.studio.activeTool() === 'search'));
  protected readonly draft = computed(() => {
    const draft = this.studio.textDraft();
    return draft?.pageIndex === this.page().index ? draft : null;
  });
  protected readonly marks = computed(() => this.studio.redactions().filter((x) => x.pageIndex === this.page().index));
  protected readonly edits = computed(() => this.studio.textEdits().filter((x) => x.pageIndex === this.page().index));
  protected readonly signatures = computed(() => this.studio.signatures().filter((x) => x.pageIndex === this.page().index));
  protected readonly fields = computed(() => this.studio.fields().filter((x) => x.pageIndex === this.page().index));
  protected readonly note = computed(() => {
    const note = this.studio.noteDraft();
    return note?.pageIndex === this.page().index ? note : null;
  });
  protected readonly colors = MARKUP_COLORS;
  protected readonly corners = ['nw', 'ne', 'sw', 'se'] as const;

  /** Something staged that the pointer has hold of, and where it would be put if let go now. */
  protected held: { kind: 'mark' | 'text' | 'signature'; id: string; rect: PdfRect; from: [number, number]; corner: Corner | null } | null = null;
  protected readonly live = signal<{ id: string; rect: PdfRect } | null>(null);
  /** The click that follows a drag, or one that only lets go of what was selected, is not for the page. */
  private spent = false;

  protected readonly matches = computed(() => this.studio.searchMatches().filter((x) => x.pageIndex === this.page().index));

  protected readonly pixelScale = computed(() => {
    const { width, height } = this.page();
    return Math.min(this.studio.zoom() * (window.devicePixelRatio || 1), Math.sqrt(MAX_PIXELS / (width * height)));
  });

  private readonly noteBox = viewChild<ElementRef<HTMLTextAreaElement>>('noteBox');

  constructor() {
    effect(() => this.noteBox()?.nativeElement.focus());
    const loader = inject(PageLoader);
    const pageIndex = computed(() => this.page().index);
    effect((onCleanup) => {
      this.studio.version();
      onCleanup(
        loader.load<PageStructure>({ type: 'getPageStructure', pageIndex: pageIndex() }, true, (found) => this.structure.set(found))
      );
    });
    effect(() => {
      const layer = this.textLayer()?.nativeElement;
      if (layer) fillTextLayer(layer, this.structure()?.lines ?? []);
    });
    effect(() => {
      this.studio.activeTool();
      this.cancelDrag();
    });
  }

  protected changeNote(change: { contents?: string; colorHex?: string }): void {
    this.studio.noteDraft.update((note) => (note ? { ...note, ...change } : null));
  }

  protected lacking(letters: string): string {
    return letters.length > 8
      ? "The document's own font cannot be reused here."
      : `The document's own font has no ${[...letters].join(' ')}.`;
  }

  protected follow(link: PageLink): void {
    if (link.target) this.studio.selectPage(link.target.pageIndex, link.target.y);
  }

  protected cancelDrag(): void {
    this.dragStart = null;
    this.dragRect.set(null);
  }

  /** Where something staged is: under the pointer, while it is being moved. */
  protected now(item: { id: string; rect: PdfRect }): PdfRect {
    const live = this.live();
    return live?.id === item.id ? live.rect : item.rect;
  }

  protected grab(
    event: PointerEvent,
    kind: 'mark' | 'text' | 'signature',
    item: RedactionMark | TextEditItem | SignatureItem,
    corner: Corner | null = null
  ): void {
    event.stopPropagation();
    this.spent = false;
    if (event.button !== 0 || this.studio.busy() || (event.target as Element).closest('button')) return;
    this.studio.select(kind, item.id);
    const from = this.clientToPdfPoint(event);
    if (!from || ('textRects' in item && item.textRects?.length)) return;
    this.held = { kind, id: item.id, rect: item.rect, from, corner };
    // Moving is by pointer from here on, so the arrow keys should work on this and not on what had the focus before.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  private moveHeld(event: PointerEvent): void {
    const held = this.held!;
    const to = this.clientToPdfPoint(event);
    if (!to) return;
    const dx = to[0] - held.from[0];
    const dy = to[1] - held.from[1];
    if (!this.live()) {
      // A click with an unsteady hand is still a click.
      if (Math.hypot(dx, dy) * this.studio.zoom() < 4) return;
      this.host.nativeElement.setPointerCapture(event.pointerId);
    }
    const { width, height } = this.page();
    this.live.set({ id: held.id, rect: held.corner ? resized(held.rect, held.corner, dx, dy, held.kind === 'signature', width, height) : moved(held.rect, dx, dy, width, height) });
  }

  protected toLeftPct(r: PdfRect): number {
    const w = this.page().width || 1;
    return (Math.min(r[0], r[2]) / w) * 100;
  }

  protected toTopPct(r: PdfRect): number {
    const h = this.page().height || 1;
    return (Math.min(r[1], r[3]) / h) * 100;
  }

  protected toWidthPct(r: PdfRect): number {
    const w = this.page().width || 1;
    return (Math.abs(r[2] - r[0]) / w) * 100;
  }

  protected toHeightPct(r: PdfRect): number {
    const h = this.page().height || 1;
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

    this.spent = tool === 'sign' && this.studio.selectedSignatureId() !== null;
    this.studio.select(null);

    if (tool === 'blackout' || tool === 'erase') {
      this.studio.textDraft.set(null);
      this.dragStart = pt;
      this.dragRect.set([pt[0], pt[1], pt[0], pt[1]]);
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
      return;
    }
  }

  protected onStageClick(event: MouseEvent): void {
    const tool = this.studio.activeTool();
    const pt = this.clientToPdfPoint(event);
    if (!pt || this.spent || this.studio.busy()) {
      this.spent = false;
      return;
    }
    const page = this.page();
    if (tool === 'sign') {
      if (this.studio.signature()) this.studio.placeSignature(page.index, pt);
      else this.studio.signing.set(true);
      return;
    }
    if (tool === 'select' || MARKUP_TOOLS.includes(tool)) {
      const selection = document.getSelection();
      if (selection && !selection.isCollapsed) return;
      const area = (r: PdfRect) => (r[2] - r[0]) * (r[3] - r[1]);
      const inside = (r: PdfRect) => pt[0] >= r[0] && pt[0] <= r[2] && pt[1] >= r[1] && pt[1] <= r[3];
      const [hit] = this.studio
        .notes()
        .filter((n) => n.pageIndex === page.index && n.areas.some(inside))
        .sort((a, b) => area(a.rect) - area(b.rect));
      if (hit) {
        this.studio.openNote(hit);
      } else if (tool === 'comment' && !this.studio.noteDraft()) {
        this.studio.noteDraft.set({
          pageIndex: page.index,
          type: 'Text',
          rect: [pt[0], pt[1], pt[0] + 20, pt[1] + 20],
          areas: [],
          contents: '',
          colorHex: this.studio.markupColor()
        });
      } else {
        this.studio.noteDraft.set(null);
      }
      return;
    }
    if (tool !== 'text') return;
    const fontSize = this.studio.activeTextSize();
    const maxX = page.width - 16;
    const x = Math.min(pt[0], maxX - 60);
    const y = Math.min(pt[1], page.height - 20 - fontSize);
    this.studio.textDraft.set({
      pageIndex: page.index,
      kind: 'add',
      rect: [x, y, Math.min(maxX, x + 220), y + fontSize * 1.6],
      text: '',
      font: this.studio.activeTextFont(),
      fontSize,
      colorHex: this.studio.activeTextColor()
    });
  }

  protected onStagePointerMove(event: PointerEvent): void {
    if (this.held) {
      this.moveHeld(event);
      return;
    }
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
    if (this.held) {
      const live = this.live();
      if (live) {
        this.studio.place(this.held.kind, live.id, live.rect);
        this.spent = true;
      }
      this.held = null;
      this.live.set(null);
      return;
    }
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
    this.studio.addRedaction(rect, mode, { source: 'manual', pageIndex: this.page().index });
  }

  protected openLineEditor(line: PageTextLine, event: MouseEvent): void {
    event.stopPropagation();
    const mappedFont: PdfFontFamily = /cour|mono|consol/i.test(line.fontName)
      ? 'Cour'
      : /time|serif|roman|georgia|garamond|minion|cambria|cmr/i.test(line.fontName) && !/sans/i.test(line.fontName)
        ? 'TiRo'
        : 'Helv';
    const pad = 1.5;
    const expanded: PdfRect = [
      Math.max(0, line.rect[0] - pad),
      Math.max(0, line.rect[1] - pad),
      line.rect[2] + pad,
      line.rect[3] + pad
    ];
    this.studio.textDraft.set({
      pageIndex: this.page().index,
      kind: 'replace',
      originalRect: expanded,
      rect: [line.rect[0], line.rect[1], Math.max(line.rect[2] + 40, line.rect[0] + 180), line.rect[3] + 6],
      text: line.text.trim(),
      font: mappedFont,
      fontSize: line.fontSize,
      colorHex: line.colorHex,
      original: true
    });
    this.studio.checkLetters();
  }

  protected openExistingTextEdit(edit: TextEditItem, event: MouseEvent): void {
    event.stopPropagation();
    if (this.spent) {
      this.spent = false;
      return;
    }
    this.studio.select('text', edit.id);
    this.studio.textDraft.set({
      pageIndex: this.page().index,
      editingId: edit.id,
      kind: edit.kind,
      originalRect: edit.originalRect,
      rect: edit.rect,
      text: edit.text,
      font: edit.font,
      fontSize: edit.fontSize,
      colorHex: edit.colorHex,
      original: edit.original
    });
    this.studio.checkLetters();
  }

  protected updateDraftText(text: string): void {
    this.studio.textDraft.update((d) => (d ? { ...d, text } : null));
    this.studio.checkLetters();
  }

  protected updateDraftFont(font: string): void {
    if (font === 'Original') {
      this.studio.textDraft.update((d) => (d ? { ...d, original: true } : null));
      this.studio.checkLetters();
      return;
    }
    if (font !== 'Helv' && font !== 'TiRo' && font !== 'Cour') return;
    this.studio.textDraft.update((d) => (d ? { ...d, font, original: false } : null));
  }

  protected updateDraftSize(fontSize: number): void {
    this.studio.textDraft.update((d) => (d ? { ...d, fontSize } : null));
  }

  protected updateDraftColor(colorHex: string): void {
    this.studio.textDraft.update((d) => (d ? { ...d, colorHex } : null));
  }

  protected commitTextDraft(): void {
    const draft = this.draft();
    if (!draft || !draft.text.trim()) return;
    if (draft.editingId) {
      this.studio.updateTextEdit(draft.editingId, {
        text: draft.text,
        font: draft.font,
        fontSize: draft.fontSize,
        colorHex: draft.colorHex,
        original: draft.original
      });
    } else {
      this.studio.addTextEdit({
        pageIndex: draft.pageIndex,
        kind: draft.kind,
        originalRect: draft.originalRect,
        rect: draft.rect,
        text: draft.text,
        font: draft.font,
        fontSize: draft.fontSize,
        colorHex: draft.colorHex,
        original: draft.original
      });
    }
    this.studio.textDraft.set(null);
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

  private clientToPdfPoint(event: MouseEvent): [number, number] | null {
    const frame = this.host.nativeElement;
    const page = this.page();
    const box = frame.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return null;
    const nx = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width));
    const ny = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height));
    return [nx * page.width, ny * page.height];
  }
}
