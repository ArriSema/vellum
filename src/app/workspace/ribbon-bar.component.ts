import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BLACKOUT_COLORS, EXEMPTION_PRESETS, LINE_COLORS, MARKUP_COLORS, PdfFontFamily, ToolMode } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { SwatchesComponent } from '../ui/swatches.component';
import { IconComponent, IconName } from '../ui/icon/icon.component';
import { LogoComponent } from '../ui/logo.component';
import { ThemeService } from '../ui/theme.service';

interface Tool {
  id: ToolMode;
  label: string;
  icon: IconName;
  hint: string;
}

interface ToolGroup extends Tool {
  tools: Tool[];
  dangerTone?: boolean;
}

const GROUPS: ToolGroup[] = [
  { id: 'select', label: 'Read', icon: 'menu_book', hint: 'Read, copy text, follow links and fill in forms', tools: [] },
  {
    id: 'highlight',
    label: 'Mark up',
    icon: 'ink_highlighter',
    hint: 'Highlight, underline, strike out and comment',
    tools: [
      { id: 'highlight', label: 'Highlight', icon: 'ink_highlighter', hint: 'Drag over the words to highlight' },
      { id: 'underline', label: 'Underline', icon: 'format_underlined', hint: 'Drag over the words to underline' },
      { id: 'strikeout', label: 'Strike out', icon: 'strikethrough_s', hint: 'Drag over the words to strike out' },
      { id: 'comment', label: 'Comment', icon: 'comment', hint: 'Select the words to comment on, or click anywhere' }
    ]
  },
  {
    id: 'text',
    label: 'Edit',
    icon: 'edit',
    hint: 'Change text, add text, sign, make forms and crop',
    tools: [
      { id: 'text', label: 'Text', icon: 'text_fields', hint: 'Click a line to edit it, or an empty spot to add text' },
      { id: 'sign', label: 'Sign', icon: 'signature', hint: 'Click where your signature should go' },
      { id: 'field', label: 'Form', icon: 'ballot', hint: 'Click or drag where a field should go. Fill it in under Read' },
      { id: 'crop', label: 'Crop', icon: 'crop', hint: 'Drag a box round what to keep' }
    ]
  },
  {
    id: 'blackout',
    label: 'Redact',
    icon: 'ink_marker',
    hint: 'Remove text and pictures for good',
    dangerTone: true,
    tools: [
      { id: 'blackout', label: 'Blackout', icon: 'ink_marker', hint: 'Select words, or drag a box elsewhere (Shift to start one on words). Leaves a box' },
      { id: 'erase', label: 'Erase', icon: 'ink_eraser', hint: 'Select words, or drag a box elsewhere (Shift to start one on words). Leaves no box' },
      { id: 'search', label: 'Search', icon: 'person_search', hint: 'Find text or personal details, and mark them all' }
    ]
  }
];

const THEME_ICONS = { system: 'brightness_auto', light: 'light_mode', dark: 'dark_mode' } as const;
const THEME_LABELS = { system: 'Theme: as the device', light: 'Theme: light', dark: 'Theme: dark' };

@Component({
  selector: 'vl-ribbon-bar',
  standalone: true,
  imports: [FormsModule, IconComponent, LogoComponent, SwatchesComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="flex flex-none flex-col gap-1.5 px-3 pt-2.5 pb-1">
      <!-- Primary top row: Brand + Minimalistic Ribbon + Quiet Actions -->
      <div class="flex flex-wrap items-center justify-between gap-2 xl:flex-nowrap">
        <!-- Left: Logo + sidebar toggle + filename -->
        <div class="flex min-w-0 items-center gap-1.5">
          @if (studio.hasDocument()) {
            <button
              type="button"
              class="vl-icon-btn"
              (click)="studio.sidebarOpen.set(!studio.sidebarOpen())"
              [attr.aria-label]="studio.sidebarOpen() ? 'Hide page rail' : 'Show page rail'"
              title="Toggle pages rail"
            >
              <vl-icon name="dock_to_right" [size]="18" />
            </button>
          }

          <button
            type="button"
            class="flex items-center rounded-full px-1 py-1 transition-opacity hover:opacity-85"
            (click)="openHome.emit()"
            title="Vellum"
          >
            <vl-logo [size]="24" />
          </button>

          @if (studio.hasDocument()) {
            <button
              type="button"
              class="hidden max-w-[10.5rem] items-center gap-1.5 truncate rounded-full bg-surface/80 px-2.5 py-1 text-xs font-medium text-ink-soft shadow-sm transition-colors hover:bg-surface hover:text-ink 2xl:inline-flex"
              (click)="openFileRequested.emit()"
              [title]="studio.filename() + ' (click to open another PDF)'"
            >
              <vl-icon name="description" [size]="14" />
              <span class="truncate">{{ studio.filename() }}</span>
            </button>
          } @else {
            <span class="vl-pill hidden bg-accent-soft text-accent sm:inline-flex">
              <vl-icon name="lock" [size]="14" />
              Stays on this device
            </span>
          }
        </div>

        <!-- Center: Minimalistic Segmented Ribbon (shown when a PDF is open) -->
        @if (studio.hasDocument()) {
          <nav class="vl-ribbon max-w-full overflow-x-auto" aria-label="Editor tools">
            @for (group of groups; track group.id) {
              <button
                type="button"
                [id]="'tool-' + group.id"
                class="vl-ribbon-item whitespace-nowrap px-3 py-1 text-[0.8125rem]"
                [class.vl-ribbon-item--active]="group === current() && !group.dangerTone"
                [class.vl-ribbon-item--danger-active]="group === current() && group.dangerTone"
                (click)="choose(group)"
                [title]="group.hint"
                [attr.aria-label]="group.label"
                [attr.aria-pressed]="group === current()"
              >
                <vl-icon [name]="group.icon" [size]="16" />
                <span class="hidden sm:inline">{{ group.label }}</span>
              </button>
            }
          </nav>
        }

        <!-- Right: Undo/Redo, Theme, Apply & Burn, Export -->
        <div class="flex items-center gap-1.5">
          @if (studio.hasDocument()) {
            <div class="hidden items-center gap-0.5 rounded-full bg-surface/80 p-0.5 shadow-sm lg:flex">
              <button
                type="button"
                class="vl-icon-btn h-7 w-7"
                [disabled]="!studio.canUndo() || studio.busy()"
                (click)="studio.undo()"
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
              >
                <vl-icon name="undo" [size]="16" />
              </button>
              <button
                type="button"
                class="vl-icon-btn h-7 w-7"
                [disabled]="!studio.canRedo() || studio.busy()"
                (click)="studio.redo()"
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo"
              >
                <vl-icon name="redo" [size]="16" />
              </button>
            </div>

            <button type="button" id="btn-find" class="vl-round-btn h-8 w-8 px-0" (click)="studio.openFind()" title="Find (Ctrl+F)" aria-label="Find">
              <vl-icon name="search" [size]="16" />
            </button>
            <button
              type="button"
              id="btn-print"
              class="vl-round-btn hidden h-8 w-8 px-0 sm:inline-flex"
              [disabled]="studio.busy()"
              (click)="studio.printPdf()"
              title="Print (Ctrl+P)"
              aria-label="Print"
            >
              <vl-icon name="print" [size]="16" />
            </button>

            @if (studio.pendingCount() > 0) {
              <button
                type="button"
                id="btn-apply-burn"
                class="py-1.5 text-xs sm:text-sm"
                [class]="studio.redactions().length > 0 ? 'vl-btn-danger' : 'vl-btn-primary'"
                [disabled]="studio.busy()"
                (click)="studio.applyPendingChanges()"
                [title]="studio.redactions().length > 0 ? 'Remove everything marked from the file for good' : 'Draw everything staged into the page'"
              >
                <vl-icon name="done_all" [size]="16" />
                <span>Apply</span>
                <span class="rounded-full bg-surface/20 px-1.5 text-xs font-bold">{{ studio.pendingCount() }}</span>
              </button>
            }

            @if (studio.handle()) {
              <button
                type="button"
                id="btn-save"
                class="vl-round-btn h-8 w-8 px-0"
                [disabled]="studio.busy() || !studio.unsaved()"
                (click)="studio.save()"
                [title]="'Save to ' + studio.handle()!.name + ' (Ctrl+S)'"
                aria-label="Save"
              >
                <vl-icon name="save" [size]="16" />
              </button>
            }

            <button
              type="button"
              id="btn-export-pdf"
              class="vl-btn-primary py-1.5 text-xs sm:text-sm"
              [disabled]="studio.busy()"
              (click)="studio.exportPdf()"
              title="Apply anything staged, check it, and download a copy"
            >
              <vl-icon name="download" [size]="16" />
              <span class="sr-only whitespace-nowrap sm:not-sr-only">Export PDF</span>
            </button>
            <button
              type="button"
              id="btn-export-otherwise"
              class="vl-round-btn h-8 w-8 px-0"
              [disabled]="studio.busy()"
              (click)="studio.exportOtherwise()"
              title="Smaller, as pictures, split, flattened or with a password"
              aria-label="Export another way"
              aria-haspopup="dialog"
            >
              <vl-icon name="more_vert" [size]="16" />
            </button>
          }

          <button
            type="button"
            class="vl-round-btn h-8 w-8 px-0"
            (click)="theme.cycle()"
            [title]="themeLabel()"
            [attr.aria-label]="themeLabel() + '. Change theme'"
          >
            <vl-icon [name]="themeIcon()" [size]="16" />
          </button>

          <button
            type="button"
            class="vl-round-btn h-8 w-8 px-0"
            [class.text-accent]="theme.highContrast()"
            (click)="theme.toggleContrast()"
            title="Toggle high contrast"
            [attr.aria-pressed]="theme.highContrast()"
            aria-label="High contrast"
          >
            <vl-icon name="contrast" [size]="16" />
          </button>
        </div>
      </div>

      <!-- What the tool in hand can do, and how it is set -->
      @if (studio.hasDocument() && current()?.tools?.length) {
        <div
          class="mx-auto flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1.5 rounded-3xl bg-surface/90 px-2.5 py-1 text-xs text-ink-soft shadow-sm"
        >
          <div class="flex items-center gap-0.5" role="group" [attr.aria-label]="current()!.label">
            @for (tool of current()!.tools; track tool.id) {
              <button
                type="button"
                [id]="'sub-' + tool.id"
                class="vl-ribbon-item whitespace-nowrap px-2.5 py-1 text-xs"
                [class]="
                  studio.activeTool() === tool.id
                    ? current()!.dangerTone
                      ? 'bg-danger-soft font-semibold text-danger'
                      : 'bg-accent-soft font-semibold text-accent'
                    : ''
                "
                (click)="studio.setTool(tool.id)"
                [title]="tool.hint"
                [attr.aria-pressed]="studio.activeTool() === tool.id"
              >
                <vl-icon class="hidden sm:block" [name]="tool.icon" [size]="14" />
                {{ tool.label }}
              </button>
            }
          </div>

          @if (current()!.id === 'highlight') {
            <span class="hidden h-3.5 w-px bg-line sm:block"></span>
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
            <span class="h-3.5 w-px bg-line"></span>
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
            <span class="h-3.5 w-px bg-line"></span>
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
              <span class="h-3.5 w-px bg-line"></span>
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
            <span class="h-3.5 w-px bg-line"></span>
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
            <span class="h-3.5 w-px bg-line"></span>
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
            <span class="h-3.5 w-px bg-line"></span>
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
            <span class="pr-1.5 text-warn" role="status">{{ lacking }}</span>
          } @else {
            <span class="hidden pr-1.5 text-ink-faint lg:inline">{{ hint() }}</span>
          }
        </div>
      }
    </header>
  `
})
export class RibbonBarComponent {
  protected readonly studio = inject(PdfStudioService);
  protected readonly theme = inject(ThemeService);

  readonly openFileRequested = output<void>();
  readonly openHome = output<void>();

  protected readonly themeIcon = computed<IconName>(() => THEME_ICONS[this.theme.mode()]);
  protected readonly themeLabel = computed(() => THEME_LABELS[this.theme.mode()]);

  protected readonly groups = GROUPS;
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
    if (!draft) return this.currentTool()?.hint;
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
  protected readonly current = computed(
    () => GROUPS.find((g) => g.id === this.studio.activeTool() || g.tools.some((t) => t.id === this.studio.activeTool())) ?? null
  );
  protected readonly currentTool = computed(() => this.current()?.tools.find((t) => t.id === this.studio.activeTool()));
  /** The tool last used in each group, which choosing the group brings back. */
  private readonly last = new Map<ToolGroup, ToolMode>();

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

  protected choose(group: ToolGroup): void {
    const before = this.current();
    if (before) this.last.set(before, this.studio.activeTool());
    if (before !== group) this.studio.setTool(this.last.get(group) ?? group.id);
  }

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
