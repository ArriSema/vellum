import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import {
  FormField,
  LINE_COLORS,
  MARKUP_COLORS,
  PageInfo,
  PageLink,
  PageStructure,
  PageTextLine,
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
import { colourBehind, familyLike, letterAt, lookOf, textStyle } from '../editor/text-look';
import { fillTextLayer } from '../reader/text-layer';
import { IconComponent } from '../ui/icon/icon.component';
import { SwatchesComponent } from '../ui/swatches.component';

/** The most pixels a page is drawn with: past this a closer look costs memory and shows nothing more. */
const MAX_PIXELS = 16e6;

type Corner = 'nw' | 'ne' | 'sw' | 'se';

const MARKUP_TOOLS: ToolMode[] = ['highlight', 'underline', 'strikeout', 'comment'];

const NOTE_TITLES: Record<string, string> = { Highlight: 'Highlight', Underline: 'Underline', StrikeOut: 'Strike out' };

/** One page: its picture, its words and links, and whatever is staged on it. */
@Component({
  selector: 'vl-page-view',
  standalone: true,
  imports: [FormFieldComponent, IconComponent, PageImageComponent, SwatchesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'absolute block bg-white shadow-lg ring-1 ring-line/70',
    role: 'group',
    '[attr.aria-label]': "'Page ' + (page().index + 1)",
    '[attr.data-page]': 'page().index',
    '[class.select-none]': '!wordsSelectable()',
    '[class.cursor-crosshair]': "drawing() || studio.activeTool() === 'comment' || studio.activeTool() === 'sign'",
    '[class.cursor-grab]': "studio.activeTool() === 'pan'",
    '[class.cursor-text]': "studio.activeTool() === 'text'",
    '[style.touch-action]': "drawing() ? 'pinch-zoom' : null",
    '(pointerdown)': 'onStagePointerDown($event)',
    // A box being drawn should not select words as it goes.
    '(mousedown)': 'dragStart && $event.preventDefault()',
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
        [style.cursor]="drawing() || studio.activeTool() === 'comment' ? 'inherit' : null"
        [style.width.px]="page().width"
        [style.height.px]="page().height"
        [style.transform]="'scale(' + studio.zoom() + ')'"
      ></div>
    }

    @if (studio.activeTool() === 'select' || studio.activeTool() === 'pan') {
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

    <!-- The old words of lines that have been edited, or are being, out of sight -->
    @for (cover of covers(); track cover.id) {
      <div
        class="absolute"
        [attr.data-cover]="cover.id"
        [style.background]="cover.backing"
        [style.left.%]="toLeftPct(cover.rect)"
        [style.top.%]="toTopPct(cover.rect)"
        [style.width.%]="toWidthPct(cover.rect)"
        [style.height.%]="toHeightPct(cover.rect)"
        (pointerdown)="$event.stopPropagation()"
        (click)="openCovered(cover.id, $event)"
      ></div>
    }

    <!-- Edited and added text, waiting to be applied -->
    @for (edit of edits(); track edit.id) {
      <div
        class="vl-text-edit vl-movable group"
        [class.vl-text-edit--selected]="studio.selectedTextEditId() === edit.id"
        [attr.data-staged]="edit.id"
        [style]="textStyle(edit, now(edit), page().width, studio.zoom())"
        (pointerdown)="grab($event, 'text', edit)"
        (click)="openExistingTextEdit(edit, $event)"
        >{{ edit.text || ' ' }}<button
          type="button"
          class="absolute -right-3 -top-3 hidden h-5 w-5 items-center justify-center rounded-full bg-danger text-surface shadow group-hover:flex"
          (click)="removeTextEdit(edit.id, $event)"
          aria-label="Remove staged text edit"
        >
          <vl-icon name="close" [size]="14" />
        </button></div>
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

    <!-- The form's fields, being made -->
    @if (studio.activeTool() === 'field') {
      @for (field of fields(); track field.index) {
        @let box = { id: 'field-' + field.index, rect: field.rect };
        @let held = studio.fieldInHand() === field;
        <div
          class="vl-movable absolute border bg-accent/10"
          [class]="held ? 'border-2 border-accent' : 'border-accent/60'"
          [attr.data-field]="field.name"
          [style.left.%]="toLeftPct(now(box))"
          [style.top.%]="toTopPct(now(box))"
          [style.width.%]="toWidthPct(now(box))"
          [style.height.%]="toHeightPct(now(box))"
          [title]="field.label"
          (pointerdown)="grab($event, 'field', box)"
          (click)="$event.stopPropagation()"
        >
          @if (held) {
            @for (corner of corners; track corner) {
              <span class="vl-handle" [class]="'vl-handle--' + corner" (pointerdown)="grab($event, 'field', box, corner)"></span>
            }
          }
        </div>
      }
      @if (studio.fieldInHand(); as field) {
        @if (field.pageIndex === page().index && !live()) {
          <form
            id="field-editor"
            class="absolute z-30 w-64 max-w-[92%] rounded-2xl border border-line bg-surface p-3 shadow-xl"
            [style.left.%]="Math.min(55, Math.max(2, toLeftPct(field.rect)))"
            [style.top.%]="toTopPct(field.rect) > 65 ? null : toTopPct(field.rect) + toHeightPct(field.rect) + 1.5"
            [style.bottom.%]="toTopPct(field.rect) > 65 ? 101.5 - toTopPct(field.rect) : null"
            (pointerdown)="$event.stopPropagation()"
            (click)="$event.stopPropagation()"
            (submit)="$event.preventDefault()"
            (keydown.escape)="$event.stopPropagation(); studio.fieldHeld.set(null)"
          >
            <label class="block text-xs font-semibold text-ink-soft">
              Name
              <input
                #nameBox
                id="field-name"
                class="vl-input mt-1 text-sm"
                maxlength="100"
                autocomplete="off"
                [value]="shortName(field)"
                (keydown.enter)="nameBox.blur()"
                (change)="studio.changeField(field, { name: nameBox.value })"
              />
            </label>
            <p class="mt-1 text-[0.6875rem] leading-4 text-ink-faint">Read out by screen readers, and seen when pointing at the field.</p>
            @if (field.kind === 'text') {
              <label class="mt-2 flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
                <input #linesBox type="checkbox" class="h-4 w-4 accent-accent" [checked]="field.multiline" (change)="studio.changeField(field, { multiline: linesBox.checked })" />
                Takes several lines
              </label>
            }
            @if (field.kind === 'choice' && plainOptions(field)) {
              <label class="mt-2 block text-xs font-semibold text-ink-soft">
                Choices, one to a line
                <textarea #optionsBox id="field-options" rows="4" class="vl-input mt-1 resize-none text-sm" [value]="optionsOf(field)" (change)="setOptions(field, optionsBox.value)"></textarea>
              </label>
            }
            <div class="mt-2 flex items-center justify-between">
              <button type="button" class="vl-icon-btn h-7 w-7 hover:text-danger" (click)="studio.deleteField(field)" title="Delete field" aria-label="Delete field">
                <vl-icon name="delete" [size]="16" />
              </button>
              <button type="button" class="vl-btn-primary py-1 text-xs" (click)="studio.fieldHeld.set(null)">Done</button>
            </div>
          </form>
        }
      }
    }

    <!-- What a crop would keep, with the rest in shade -->
    @if (crop(); as box) {
      <div class="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          class="absolute"
          style="box-shadow: 0 0 0 9999px rgb(2 6 23 / 0.45)"
          [style.left.%]="toLeftPct(now(box))"
          [style.top.%]="toTopPct(now(box))"
          [style.width.%]="toWidthPct(now(box))"
          [style.height.%]="toHeightPct(now(box))"
        ></div>
      </div>
      <div
        id="crop-box"
        class="vl-movable absolute border-2 border-accent"
        [style.left.%]="toLeftPct(now(box))"
        [style.top.%]="toTopPct(now(box))"
        [style.width.%]="toWidthPct(now(box))"
        [style.height.%]="toHeightPct(now(box))"
        (pointerdown)="grab($event, 'crop', box)"
        (click)="$event.stopPropagation()"
      >
        @for (corner of corners; track corner) {
          <span class="vl-handle" [class]="'vl-handle--' + corner" (pointerdown)="grab($event, 'crop', box, corner)"></span>
        }
      </div>
    }

    <!-- Active live drag rectangle -->
    @if (dragRect(); as dr) {
      <div
        class="pointer-events-none absolute rounded-[2px]"
        [class]="
          studio.activeTool() === 'crop' || studio.activeTool() === 'field'
            ? 'border-2 border-accent'
            : studio.activeTool() === 'blackout'
            ? 'border-2 border-danger bg-ink/60'
            : 'border-2 border-dashed border-danger bg-white/75'
        "
        [style.left.%]="toLeftPct(dr)"
        [style.top.%]="toTopPct(dr)"
        [style.width.%]="toWidthPct(dr)"
        [style.height.%]="toHeightPct(dr)"
      ></div>
    }

    <!-- The words a new comment is on -->
    @for (part of commented(); track $index) {
      <div
        class="pointer-events-none absolute mix-blend-multiply"
        [style.background]="studio.noteDraft()?.colorHex"
        [style.left.%]="toLeftPct(part.rect)"
        [style.top.%]="toTopPct(part.rect)"
        [style.width.%]="toWidthPct(part.rect)"
        [style.height.%]="toHeightPct(part.rect)"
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
          <span class="vl-eyebrow text-accent">{{ note.index === undefined ? 'Comment' : (noteTitles[note.type] || 'Comment') }}</span>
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
          (input)="changeNote(noteBox.value)"
          (keydown.meta.enter)="studio.saveNote(note)"
          (keydown.control.enter)="studio.saveNote(note)"
        ></textarea>
        <div class="flex items-center gap-1.5">
          <vl-swatches
            [colors]="note.type === 'Underline' || note.type === 'StrikeOut' ? lineColors : colors"
            [value]="note.colorHex"
            (picked)="studio.recolourNote($event)"
          />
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

    <!-- Text being typed, in its place. The unseen copy of the words gives the box its size. -->
    @if (draft(); as draft) {
      <div
        class="vl-text-edit vl-text-edit--typing"
        [style]="textStyle(draft, draft.rect, page().width, studio.zoom())"
        (pointerdown)="$event.stopPropagation()"
        (click)="$event.stopPropagation()"
      >
        <span class="invisible" aria-hidden="true">{{ draft.text + '\u200b' }}</span>
        <textarea
          #textBox
          id="text-draft"
          rows="1"
          spellcheck="false"
          [attr.aria-label]="draft.kind === 'replace' ? 'Edit this line' : 'New text'"
          [value]="draft.text"
          (input)="studio.changeText({ text: textBox.value })"
          (keydown)="onDraftKey($event)"
        ></textarea>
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

  protected readonly drawing = computed(() => ['blackout', 'erase', 'crop', 'field'].includes(this.studio.activeTool()));
  protected readonly crop = computed(() => {
    const box = this.studio.cropBox();
    return box?.pageIndex === this.page().index ? { id: 'crop', rect: box.rect } : null;
  });
  protected readonly wordsSelectable = computed(() => !['text', 'sign', 'crop', 'field', 'pan'].includes(this.studio.activeTool()));
  protected readonly matchesStageable = computed(() => !this.studio.findOpen() && (['blackout', 'erase', 'search'].includes(this.studio.activeTool())));
  protected readonly draft = computed(() => {
    const draft = this.studio.textDraft();
    return draft?.pageIndex === this.page().index ? draft : null;
  });
  protected readonly marks = computed(() => this.studio.redactions().filter((x) => x.pageIndex === this.page().index));
  private readonly allEdits = computed(() => this.studio.textEdits().filter((x) => x.pageIndex === this.page().index));
  /** Without the one open for typing. */
  protected readonly edits = computed(() => this.allEdits().filter((x) => x.id !== this.draft()?.editingId));
  protected readonly covers = computed(() => {
    const draft = this.draft();
    return [...this.edits(), ...(draft ? [{ ...draft, id: '' }] : [])].flatMap((x) =>
      x.kind === 'replace' && x.originalRect ? [{ id: x.id, rect: x.originalRect, backing: x.look?.backing ?? '#ffffff' }] : []
    );
  });
  protected readonly signatures = computed(() => this.studio.signatures().filter((x) => x.pageIndex === this.page().index));
  protected readonly fields = computed(() => this.studio.fields().filter((x) => x.pageIndex === this.page().index));
  protected readonly note = computed(() => {
    const note = this.studio.noteDraft();
    return note?.pageIndex === this.page().index ? note : null;
  });
  protected readonly commented = computed(() => this.studio.noteDraft()?.on?.filter((x) => x.pageIndex === this.page().index) ?? []);
  protected readonly colors = MARKUP_COLORS;
  protected readonly lineColors = LINE_COLORS;
  protected readonly noteTitles = NOTE_TITLES;
  protected readonly textStyle = textStyle;
  protected readonly corners = ['nw', 'ne', 'sw', 'se'] as const;

  /** Something staged that the pointer has hold of, and where it would be put if let go now. */
  protected held: { kind: 'mark' | 'text' | 'signature' | 'crop' | 'field'; id: string; rect: PdfRect; from: [number, number]; corner: Corner | null } | null = null;
  protected readonly live = signal<{ id: string; rect: PdfRect } | null>(null);
  /** The click that follows a drag, or one that only lets go of what was selected, is not for the page. */
  private spent = false;

  protected readonly matches = computed(() => this.studio.searchMatches().filter((x) => x.pageIndex === this.page().index));

  protected readonly pixelScale = computed(() => {
    const { width, height } = this.page();
    return Math.min(this.studio.zoom() * (window.devicePixelRatio || 1), Math.sqrt(MAX_PIXELS / (width * height)));
  });

  private readonly noteBox = viewChild<ElementRef<HTMLTextAreaElement>>('noteBox');

  private readonly textBox = viewChild<ElementRef<HTMLTextAreaElement>>('textBox');
  /** Changes when other words are opened, but not as they are typed or set differently. */
  private readonly opened = computed(() => {
    const d = this.draft();
    return d ? `${d.editingId}:${d.rect}:${d.was}` : '';
  });

  constructor() {
    effect(() => this.noteBox()?.nativeElement.focus());
    effect(() => {
      this.opened();
      const box = this.textBox()?.nativeElement;
      const caret = untracked(this.draft)?.caret ?? 0;
      // After the words are in it.
      if (box) queueMicrotask(() => {
        box.focus({ preventScroll: true });
        box.setSelectionRange(caret, caret);
      });
    });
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

  protected changeNote(contents: string): void {
    this.studio.noteDraft.update((note) => (note ? { ...note, contents } : null));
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
    kind: 'mark' | 'text' | 'signature' | 'crop' | 'field',
    item: RedactionMark | TextEditItem | SignatureItem | { id: string; rect: PdfRect },
    corner: Corner | null = null
  ): void {
    event.stopPropagation();
    this.spent = false;
    if (event.button !== 0 || this.studio.busy() || (event.target as Element).closest('button')) return;
    if (kind === 'field') this.studio.fieldHeld.set({ pageIndex: this.page().index, index: Number(item.id.slice(6)) });
    else if (kind !== 'crop') this.studio.select(kind, item.id);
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

  /** Whether a point is on a line of text, or as near to one as a hand aiming for it would come. */
  private onWords([x, y]: [number, number]): boolean {
    return (this.structure()?.lines ?? []).some(({ rect: [x0, y0, x1, y1] }) => {
      const slack = Math.min(4, (y1 - y0) * 0.2);
      return x >= x0 - slack && x <= x1 + slack && y >= y0 - slack && y <= y1 + slack;
    });
  }

  protected onStagePointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.studio.busy()) return;
    const tool = this.studio.activeTool();
    // Of two pages side by side, the one touched is the one meant.
    if (this.studio.view() !== 'column') this.studio.activePageIndex.set(this.page().index);
    const pt = this.clientToPdfPoint(event);
    if (!pt) return;

    this.spent = (tool === 'sign' && this.studio.selectedSignatureId() !== null) || this.studio.textDraft() !== null;
    this.studio.finishText();
    this.studio.select(null);
    if (this.studio.fieldHeld()) {
      // What is being typed about it is taken in first. This click only puts it down.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      this.studio.fieldHeld.set(null);
      return;
    }

    if (this.drawing()) {
      // On words, the browser selects them. A finger draws, and selects by being held down.
      if (tool !== 'crop' && tool !== 'field' && event.pointerType !== 'touch' && !event.shiftKey && this.onWords(pt)) return;
      event.stopPropagation();
      document.getSelection()?.removeAllRanges();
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
        void this.studio.openNote(hit);
      } else if (this.studio.noteDraft()) {
        // A click away from a comment keeps what was written.
        void this.studio.finishNote();
        this.studio.noteDraft.set(null);
      } else if (tool === 'comment') {
        this.studio.noteDraft.set({
          pageIndex: page.index,
          type: 'Text',
          rect: [pt[0], pt[1], pt[0] + 20, pt[1] + 20],
          areas: [],
          contents: '',
          saved: '',
          colorHex: this.studio.markupColor()
        });
      }
      return;
    }
    if (tool !== 'text') return;
    const fontSize = this.studio.activeTextSize();
    const maxX = page.width - 16;
    const x = Math.min(pt[0], maxX - 60);
    // So that the words stand where the click was, not under it.
    const y = Math.max(0, Math.min(pt[1] - fontSize * 0.6, page.height - 20 - fontSize));
    this.studio.startText({
      pageIndex: page.index,
      kind: 'add',
      rect: [x, y, Math.min(maxX, x + 220), y + fontSize * 1.6],
      text: '',
      font: this.studio.activeTextFont(),
      fontSize,
      colorHex: this.studio.activeTextColor(),
      caret: 0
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
      const field = this.held.kind === 'field' ? this.studio.fieldInHand() : null;
      if (live && field) {
        this.held = null;
        // Shown where it was put until the file has it there.
        void this.studio.changeField(field, { rect: live.rect }).then(() => this.live.set(null));
        return;
      }
      if (live) {
        if (this.held.kind === 'crop') this.studio.cropBox.set({ pageIndex: this.page().index, rect: live.rect });
        else if (this.held.kind !== 'field') this.studio.place(this.held.kind, live.id, live.rect);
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
    if (this.studio.activeTool() === 'field') {
      void this.studio.addField(this.page().index, this.fieldBox(rect));
      return;
    }
    if (rect[2] - rect[0] < 5 || rect[3] - rect[1] < 5) return;
    if (this.studio.activeTool() === 'crop') {
      const { index, width, height } = this.page();
      this.studio.cropBox.set({ pageIndex: index, rect: [Math.max(0, rect[0]), Math.max(0, rect[1]), Math.min(width, rect[2]), Math.min(height, rect[3])] });
      return;
    }
    const mode = this.studio.activeTool() === 'erase' ? 'erase' : 'blackout';
    this.studio.addRedaction(rect, mode, { source: 'manual', pageIndex: this.page().index });
  }

  /** The box drawn for a field, or for a click one of the usual size. */
  private fieldBox([x0, y0, x1, y1]: PdfRect): PdfRect {
    const { width, height } = this.page();
    const tick = this.studio.fieldKind() === 'checkbox';
    const clicked = x1 - x0 < 5 || y1 - y0 < 5;
    let [w, h] = clicked ? [tick ? 14 : Math.min(180, width * 0.5), tick ? 14 : 20] : [x1 - x0, Math.max(10, y1 - y0)];
    // A tick box is square.
    if (tick) w = h = Math.max(8, Math.min(w, h));
    const x = Math.max(0, Math.min(width - w, clicked && tick ? x0 - w / 2 : x0));
    const y = Math.max(0, Math.min(height - h, clicked ? y0 - h / 2 : y0));
    return [x, y, x + w, y + h];
  }

  /** The last part of a field's name: what comes before is that of a group it is in. */
  protected shortName(field: FormField): string {
    return field.name.split('.').at(-1)!;
  }

  protected optionsOf(field: FormField): string {
    return field.options.map((o) => o.label).join('\n');
  }

  /** Whether the choices can be written anew: not where each stands for a code that is not seen here. */
  protected plainOptions(field: FormField): boolean {
    return field.options.every((o) => o.label === o.value);
  }

  protected setOptions(field: FormField, typed: string): void {
    void this.studio.changeField(field, { options: typed.split('\n') });
  }

  protected openLineEditor(line: PageTextLine, event: MouseEvent): void {
    event.stopPropagation();
    const at = this.clientToPdfPoint(event);
    if (!at || this.studio.busy()) return;
    const pad = 1.5;
    const expanded: PdfRect = [
      Math.max(0, line.rect[0] - pad),
      Math.max(0, line.rect[1] - pad),
      line.rect[2] + pad,
      line.rect[3] + pad
    ];
    const rect: PdfRect = [line.rect[0], line.rect[1], Math.max(line.rect[2] + 40, line.rect[0] + 180), line.rect[3] + 6];
    const picture = this.host.nativeElement.querySelector<HTMLImageElement>('vl-page-image img');
    const draft = {
      pageIndex: this.page().index,
      kind: 'replace' as const,
      originalRect: expanded,
      rect,
      text: line.text.trim(),
      font: familyLike(line.fontName),
      fontSize: line.fontSize,
      colorHex: line.colorHex,
      original: true,
      look: lookOf(line, rect, colourBehind(picture, expanded, this.page()))
    };
    // A click from the keyboard is not at a place.
    this.studio.startText({ ...draft, caret: event.detail === 0 ? draft.text.length : letterAt(draft, rect, at) });
  }

  protected openExistingTextEdit(edit: TextEditItem, event: MouseEvent): void {
    event.stopPropagation();
    if (this.spent) {
      this.spent = false;
      return;
    }
    const at = this.clientToPdfPoint(event);
    const { id, ...draft } = edit;
    this.studio.startText({ ...draft, editingId: id, caret: at ? letterAt(edit, edit.rect, at) : edit.text.length });
  }

  /** A click where the old words were, which may be all there is to click if they were taken out or moved. */
  protected openCovered(id: string, event: MouseEvent): void {
    event.stopPropagation();
    this.spent = false;
    const edit = this.allEdits().find((x) => x.id === id);
    if (edit && this.studio.activeTool() === 'text') this.openExistingTextEdit(edit, event);
  }

  protected onDraftKey(event: KeyboardEvent): void {
    if (event.isComposing) return;
    const replacing = this.draft()?.kind === 'replace';
    if (event.key === 'Escape') {
      event.stopPropagation();
      this.studio.textDraft.set(null);
    } else if (event.key === 'Enter' && !event.shiftKey && (replacing || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      this.studio.finishText();
    }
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
