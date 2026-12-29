import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BLACKOUT_COLORS, EXEMPTION_PRESETS, PdfFontFamily, ToolMode } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent, IconName } from '../ui/icon/icon.component';
import { LogoComponent } from '../ui/logo.component';
import { ThemeService } from '../ui/theme.service';

interface RibbonTool {
  id: ToolMode;
  label: string;
  icon: IconName;
  hint: string;
  dangerTone?: boolean;
}

const RIBBON_TOOLS: RibbonTool[] = [
  { id: 'select', label: 'Read', icon: 'menu_book', hint: 'Read, select and copy text, and follow links' },
  { id: 'blackout', label: 'Blackout', icon: 'ink_marker', hint: 'Remove what is underneath and leave a solid box', dangerTone: true },
  { id: 'erase', label: 'Erase', icon: 'ink_eraser', hint: 'Remove what is underneath and leave no box', dangerTone: true },
  { id: 'text', label: 'Edit text', icon: 'text_fields', hint: 'Click text to replace it, or an empty spot to add some' },
  { id: 'search', label: 'Search', icon: 'person_search', hint: 'Find text or personal details and mark them all' },
  { id: 'pages', label: 'Pages', icon: 'grid_view', hint: 'Reorder, rotate, merge or delete pages' },
  { id: 'metadata', label: 'Metadata', icon: 'policy', hint: 'See and scrub the file\'s hidden data' }
];

const THEME_ICONS = { system: 'brightness_auto', light: 'light_mode', dark: 'dark_mode' } as const;
const THEME_LABELS = { system: 'Theme: as the device', light: 'Theme: light', dark: 'Theme: dark' };

@Component({
  selector: 'vl-ribbon-bar',
  standalone: true,
  imports: [FormsModule, IconComponent, LogoComponent],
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
            @for (tool of tools; track tool.id) {
              <button
                type="button"
                [id]="'tool-' + tool.id"
                class="vl-ribbon-item whitespace-nowrap px-2.5 py-1 text-[0.8125rem]"
                [class.vl-ribbon-item--active]="studio.activeTool() === tool.id && !tool.dangerTone"
                [class.vl-ribbon-item--danger-active]="studio.activeTool() === tool.id && tool.dangerTone"
                (click)="studio.setTool(tool.id)"
                [title]="tool.hint"
                [attr.aria-label]="tool.label"
                [attr.aria-pressed]="studio.activeTool() === tool.id"
              >
                <vl-icon [name]="tool.icon" [size]="16" />
                <!-- With Apply beside it the row is full: only the tool in use keeps its name on a narrower screen. -->
                <span
                  class="hidden"
                  [class]="studio.pendingCount() > 0 && studio.activeTool() !== tool.id ? 'min-[1400px]:inline' : 'sm:inline'"
                  >{{ tool.label }}</span
                >
                @if (tool.id === 'metadata' && studio.metadataIssueCount() > 0) {
                  <span
                    class="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warn-soft px-1 text-[0.6875rem] font-bold text-warn"
                  >
                    {{ studio.metadataIssueCount() }}
                  </span>
                }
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
                class="vl-btn-danger py-1.5 text-xs sm:text-sm"
                [disabled]="studio.busy()"
                (click)="studio.applyPendingChanges()"
                title="Remove everything staged from the file for good"
              >
                <vl-icon name="done_all" [size]="16" />
                <span>Apply</span>
                <span class="rounded-full bg-surface/20 px-1.5 text-xs font-bold">{{ studio.pendingCount() }}</span>
              </button>
            }

            <button
              type="button"
              id="btn-export-pdf"
              class="vl-btn-primary py-1.5 text-xs sm:text-sm"
              [disabled]="studio.busy()"
              (click)="studio.exportPdf()"
              title="Apply anything staged, check it, and download"
            >
              <vl-icon name="download" [size]="16" />
              <span class="sr-only whitespace-nowrap sm:not-sr-only">Export PDF</span>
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

      <!-- Contextual micro-bar: only shown for tools with inline options -->
      @if (studio.hasDocument() && (studio.activeTool() === 'blackout' || studio.activeTool() === 'erase' || studio.activeTool() === 'text')) {
        <div
          class="mx-auto flex flex-wrap items-center justify-center gap-3 rounded-full bg-surface/90 px-4 py-1 text-xs text-ink-soft shadow-sm"
        >
          @if (studio.activeTool() === 'blackout') {
            <span class="font-semibold text-danger">Blackout</span>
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
            <span class="hidden text-ink-faint md:inline">Drag over text or images</span>
          }

          @if (studio.activeTool() === 'erase') {
            <span class="font-semibold text-danger">Erase</span>
            <span class="h-3.5 w-px bg-line"></span>
            <span>Drag over text or images. What was there goes, with no box left behind.</span>
          }

          @if (studio.activeTool() === 'text') {
            <span class="font-semibold text-accent">Edit text</span>
            <span class="h-3.5 w-px bg-line"></span>
            <label class="flex items-center gap-1.5">
              <span class="text-ink-faint">Font</span>
              <select
                class="rounded-full border border-line bg-canvas px-2.5 py-0.5 text-xs text-ink focus:border-accent focus:outline-none"
                [ngModel]="studio.activeTextFont()"
                (ngModelChange)="setFont($event)"
              >
                <option value="Helv">Helvetica (Sans)</option>
                <option value="TiRo">Times (Serif)</option>
                <option value="Cour">Courier (Mono)</option>
              </select>
            </label>
            <label class="flex items-center gap-1.5">
              <span class="text-ink-faint">Size</span>
              <input
                type="number"
                min="6"
                max="72"
                class="w-14 rounded-full border border-line bg-canvas px-2 py-0.5 text-center text-xs text-ink focus:border-accent focus:outline-none"
                [ngModel]="studio.activeTextSize()"
                (ngModelChange)="studio.activeTextSize.set(+$event || 12)"
              />
            </label>
            <label class="flex items-center gap-1.5">
              <span class="text-ink-faint">Ink</span>
              <input
                type="color"
                class="h-5 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
                [ngModel]="studio.activeTextColor()"
                (ngModelChange)="studio.activeTextColor.set($event)"
              />
            </label>
            <span class="hidden text-ink-faint md:inline">Click a line to edit it, or an empty spot to add text</span>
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

  protected readonly tools = RIBBON_TOOLS;
  protected readonly blackoutColors = BLACKOUT_COLORS;
  protected readonly exemptionPresets = EXEMPTION_PRESETS;

  protected setFont(font: string): void {
    if (font === 'Helv' || font === 'TiRo' || font === 'Cour') {
      this.studio.activeTextFont.set(font as PdfFontFamily);
    }
  }
}
