import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BLACKOUT_COLORS, EXEMPTION_PRESETS, LINE_COLORS, MARKUP_COLORS, PdfFontFamily } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';
import { SwatchesComponent } from '../ui/swatches.component';
import { ToolGroup } from './tools';

/** The row under the ribbon: the tool in hand, how it is set, and what to do with it. */
@Component({
  selector: 'vl-tool-settings',
  standalone: true,
  imports: [FormsModule, IconComponent, SwatchesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div class="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-1 text-xs text-ink-soft max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:whitespace-nowrap">
      @if (group().inRow) {
        <!-- Where people go back and forth between tools, they are kept at hand -->
        <div class="-ml-2 flex flex-none items-center gap-0.5" role="group" [attr.aria-label]="group().label">
          @for (tool of group().tools; track tool.id) {
            <button
              type="button"
              [id]="'sub-' + tool.id"
              class="vl-ribbon-item whitespace-nowrap px-2.5 py-1 text-xs"
              [class]="
                studio.activeTool() === tool.id
                  ? group().danger
                    ? 'bg-danger-soft font-semibold text-danger'
                    : 'bg-accent-soft font-semibold text-accent'
                  : ''
              "
              (click)="studio.setTool(tool.id)"
              [title]="tool.hint"
              [attr.aria-pressed]="studio.activeTool() === tool.id"
            >
              <vl-icon class="hidden sm:flex" [name]="tool.icon" [size]="14" />
              {{ tool.label }}
            </button>
          }
        </div>
      } @else {
        <span class="flex-none text-ink">
          <span class="font-semibold">{{ group().label }}</span>@if (tool() && tool()!.label !== group().label) {<span>: {{ tool()!.label }}</span>}
        </span>
      }

      @if (group().id === 'mark') {
        <span class="h-4 w-px flex-none bg-ink/15"></span>
        <vl-swatches
          [colors]="studio.activeTool() === 'underline' || studio.activeTool() === 'strikeout' ? lineColors : markupColors"
          [value]="studio.markupColor()"
          (picked)="studio.setMarkupColor($event)"
        />
      }
      @if (selectionAction(); as action) {
        <!-- For words selected by finger or keyboard, or before this tool was chosen -->
        <button
          type="button"
          id="btn-mark-selection"
          class="vl-btn-primary px-3 py-1 text-xs"
          (pointerdown)="$event.preventDefault()"
          (click)="studio.useSelection()"
        >
          {{ action }}
        </button>
      }

      @if (studio.activeTool() === 'sign') {
        <span class="h-4 w-px flex-none bg-ink/15"></span>
        @if (studio.signature(); as ink) {
          <img [src]="ink.url" alt="Your signature" class="h-6 max-w-24 rounded bg-white object-contain px-1" />
          <button type="button" class="vl-btn py-1 text-xs" (click)="studio.signing.set(true)">Change</button>
        } @else {
          <button type="button" id="btn-new-signature" class="vl-btn-primary py-1 text-xs" (click)="studio.signing.set(true)">
            Make a signature
          </button>
        }
      }

      @if (studio.activeTool() === 'field') {
        <span class="h-4 w-px flex-none bg-ink/15"></span>
        <div class="flex items-center gap-0.5" role="group" aria-label="Kind of field">
          @for (kind of fieldKinds; track kind.id) {
            <button
              type="button"
              [id]="'field-' + kind.id"
              class="vl-ribbon-item whitespace-nowrap px-2.5 py-1 text-xs"
              [class]="studio.fieldKind() === kind.id ? 'bg-accent-soft font-semibold text-accent' : ''"
              [attr.aria-pressed]="studio.fieldKind() === kind.id"
              (click)="studio.fieldKind.set(kind.id)"
            >
              {{ kind.label }}
            </button>
          }
        </div>
      }

      @if (studio.activeTool() === 'crop') {
        @if (studio.cropBox(); as box) {
          <span class="h-4 w-px flex-none bg-ink/15"></span>
          @if (studio.pagesLike(box.pageIndex).length > 1) {
            <select
              #cropPages
              id="crop-pages"
              aria-label="Pages to crop"
              class="rounded-full border border-line bg-canvas px-2.5 py-0.5 text-xs text-ink focus:border-accent focus:outline-none"
              (change)="cropAll.set(cropPages.value === 'all')"
            >
              <option value="this" [selected]="!cropAll()">Page {{ box.pageIndex + 1 }}</option>
              <option value="all" [selected]="cropAll()">
                {{ studio.pagesLike(box.pageIndex).length === studio.pages().length ? 'All' : 'The' }} {{ studio.pagesLike(box.pageIndex).length }} pages{{
                  studio.pagesLike(box.pageIndex).length === studio.pages().length ? '' : ' of this size'
                }}
              </option>
            </select>
          }
          <button
            type="button"
            id="btn-crop-hide"
            class="vl-btn-primary whitespace-nowrap py-1 text-xs"
            [disabled]="studio.busy()"
            (click)="studio.crop(toCrop(), false)"
            title="What is outside stays in the file, where others can bring it back"
          >
            Hide the rest
          </button>
          <button
            type="button"
            id="btn-crop-remove"
            class="vl-btn-danger whitespace-nowrap py-1 text-xs"
            [disabled]="studio.busy()"
            (click)="studio.crop(toCrop(), true)"
            title="What is outside is taken out of the file for good"
          >
            Remove the rest
          </button>
        } @else if (studio.activePage()?.cropped) {
          <button type="button" id="btn-uncrop" class="vl-btn-secondary whitespace-nowrap py-1 text-xs" [disabled]="studio.busy()" (click)="studio.uncrop(studio.activePageIndex())">
            Show all of page {{ studio.activePageIndex() + 1 }}
          </button>
        }
      }

      @if (studio.activeTool() === 'blackout') {
        <span class="h-4 w-px flex-none bg-ink/15"></span>
        <div class="flex items-center gap-1.5">
          <span class="text-ink-faint">Fill</span>
          @for (swatch of blackoutColors; track swatch.hex) {
            <button
              type="button"
              class="h-4 w-4 rounded-full border border-line transition-transform hover:scale-110"
              [style.background]="swatch.hex"
              [class.ring-2]="studio.blackoutColor() === swatch.hex"
              [class.ring-accent]="studio.blackoutColor() === swatch.hex"
              [class.ring-offset-1]="studio.blackoutColor() === swatch.hex"
              (click)="studio.blackoutColor.set(swatch.hex)"
              [title]="swatch.name"
              [attr.aria-label]="swatch.name"
            ></button>
          }
        </div>
        <span class="h-4 w-px flex-none bg-ink/15"></span>
        <label class="flex items-center gap-1.5">
          <span class="text-ink-faint">Label</span>
          <select
            class="rounded-full border border-line bg-canvas px-2.5 py-0.5 text-xs text-ink focus:border-accent focus:outline-none"
            [ngModel]="studio.blackoutLabel()"
            (ngModelChange)="studio.blackoutLabel.set($event)"
          >
            @for (preset of exemptionPresets; track preset) {
              <option [value]="preset">{{ preset || 'None (solid box)' }}</option>
            }
          </select>
        </label>
      }

      @if (studio.activeTool() === 'text') {
        <span class="h-4 w-px flex-none bg-ink/15"></span>
        <label class="flex items-center gap-1.5">
          <span class="text-ink-faint">Font</span>
          <select
            class="rounded-full border border-line bg-canvas px-2.5 py-0.5 text-xs text-ink focus:border-accent focus:outline-none"
            [ngModel]="studio.textDraft()?.original ? 'Original' : (studio.textDraft()?.font ?? studio.activeTextFont())"
            (ngModelChange)="setFont($event)"
          >
            @if (studio.textDraft()?.kind === 'replace') {
              <option value="Original">Document's own</option>
            }
            <option value="Helv">Helvetica (Sans)</option>
            <option value="TiRo">Times (Serif)</option>
            <option value="Cour">Courier (Mono)</option>
          </select>
        </label>
        <label class="flex items-center gap-1.5">
          <span class="text-ink-faint">Size</span>
          <input
            type="number"
            min="4"
            max="144"
            step="any"
            class="w-14 rounded-full border border-line bg-canvas px-2 py-0.5 text-center text-xs text-ink focus:border-accent focus:outline-none"
            [ngModel]="size()"
            (ngModelChange)="setSize(+$event || 12)"
          />
        </label>
        <label class="flex items-center gap-1.5">
          <span class="text-ink-faint">Ink</span>
          <input
            type="color"
            class="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
            [ngModel]="(studio.textDraft()?.colorHex ?? studio.activeTextColor()).toLowerCase()"
            (ngModelChange)="setInk($event)"
          />
        </label>
      }
      @if (lacking(); as lacking) {
        <span class="text-warn" role="status">{{ lacking }}</span>
      } @else if (hint(); as hint) {
        <span class="hidden h-4 w-px flex-none bg-ink/15 lg:block"></span>
        <span class="hidden text-ink-faint lg:inline">{{ hint }}</span>
      }
    </div>
  `
})
export class ToolSettingsComponent {
  protected readonly studio = inject(PdfStudioService);
  readonly group = input.required<ToolGroup>();
  protected readonly tool = computed(() => this.group().tools.find((t) => t.id === this.studio.activeTool()));

  protected readonly markupColors = MARKUP_COLORS;
  protected readonly lineColors = LINE_COLORS;
  /** What would be done to the words selected, by the tool in hand. */
  protected readonly selectionAction = computed(() => {
    if (this.studio.textSelection().length === 0) return null;
    switch (this.studio.activeTool()) {
      case 'highlight':
      case 'underline':
      case 'strikeout':
        return 'Mark selected words';
      case 'comment':
        return 'Comment on selected words';
      case 'blackout':
      case 'erase':
        return 'Redact selected words';
      default:
        return null;
    }
  });
  protected readonly hint = computed(() => {
    const draft = this.studio.textDraft();
    if (this.studio.cropBox()) return 'Hidden parts can be brought back by anyone. Removed ones are gone.';
    if (!draft) return this.tool()?.hint;
    return draft.kind === 'replace' ? 'Enter to finish, Esc to leave it as it was' : 'Click away to finish, Esc to drop it';
  });
  /** Said when a look-alike font will be used, and why. */
  protected readonly lacking = computed(() => {
    const draft = this.studio.textDraft();
    if (!draft?.original || !draft.missing) return null;
    return draft.missing.length > 8
      ? "The document's own font cannot be reused here. A look-alike will be used."
      : `The document's own font has no ${[...draft.missing].join(' ')}. A look-alike will be used.`;
  });
  protected readonly fieldKinds = [
    { id: 'text', label: 'Text box' },
    { id: 'checkbox', label: 'Tick box' },
    { id: 'choice', label: 'List' }
  ] as const;
  protected readonly cropAll = signal(false);
  protected toCrop(): number[] {
    const page = this.studio.cropBox()!.pageIndex;
    return this.cropAll() ? this.studio.pagesLike(page) : [page];
  }

  protected readonly blackoutColors = BLACKOUT_COLORS;
  protected readonly exemptionPresets = EXEMPTION_PRESETS;

  protected setFont(font: string): void {
    const draft = this.studio.textDraft();
    if (font === 'Original') this.studio.changeText({ original: true });
    else if (draft) this.studio.changeText({ font: font as PdfFontFamily, original: false });
    if (font !== 'Original' && draft?.kind !== 'replace') this.studio.activeTextFont.set(font as PdfFontFamily);
    // Back to the words being typed.
    document.getElementById('text-draft')?.focus({ preventScroll: true });
  }

  // While a line is open these set that line, and otherwise what is added next.
  protected readonly size = computed(() => Math.round((this.studio.textDraft()?.fontSize ?? this.studio.activeTextSize()) * 10) / 10);

  protected setSize(fontSize: number): void {
    if (this.studio.textDraft()) this.studio.changeText({ fontSize });
    if (this.studio.textDraft()?.kind !== 'replace') this.studio.activeTextSize.set(fontSize);
  }

  protected setInk(colorHex: string): void {
    if (this.studio.textDraft()) this.studio.changeText({ colorHex });
    if (this.studio.textDraft()?.kind !== 'replace') this.studio.activeTextColor.set(colorHex);
  }
}
