import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BLACKOUT_COLORS, EXEMPTION_PRESETS, PdfFontFamily, ToolMode } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent, IconName } from '../ui/icon.component';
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
  { id: 'select', label: 'Select', icon: 'pointer', hint: 'Browse and select staged marks' },
  { id: 'blackout', label: 'Blackout', icon: 'blackout', hint: 'Strip content and burn solid box', dangerTone: true },
  { id: 'erase', label: 'Erase', icon: 'erase', hint: 'Strip text & images cleanly with no box', dangerTone: true },
  { id: 'text', label: 'Edit Text', icon: 'text', hint: 'Click text to replace or click to add' },
  { id: 'search', label: 'Search', icon: 'search', hint: 'Find text or PII and batch redact' },
  { id: 'pages', label: 'Pages', icon: 'pages', hint: 'Reorder, rotate, merge, or delete pages' },
  { id: 'metadata', label: 'Metadata', icon: 'metadata', hint: 'Inspect & scrub hidden PDF metadata' }
];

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
              <vl-icon name="sidebar" [size]="18" />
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
              [title]="studio.filename() + ' — Click to open another PDF'"
            >
              <vl-icon name="file" [size]="13" />
              <span class="truncate">{{ studio.filename() }}</span>
            </button>
          } @else {
            <span class="vl-pill hidden bg-accent-soft text-accent sm:inline-flex">
              <vl-icon name="lock" [size]="12" />
              100% local · MuPDF WASM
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
                [attr.aria-pressed]="studio.activeTool() === tool.id"
              >
                <vl-icon [name]="tool.icon" [size]="15" />
                <span class="hidden sm:inline">{{ tool.label }}</span>
                @if (tool.id === 'metadata' && studio.metadataIssueCount() > 0) {
                  <span
                    class="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warn-soft px-1 text-[0.625rem] font-bold text-warn"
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
                <vl-icon name="undo" [size]="15" />
              </button>
              <button
                type="button"
                class="vl-icon-btn h-7 w-7"
                [disabled]="!studio.canRedo() || studio.busy()"
                (click)="studio.redo()"
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo"
              >
                <vl-icon name="redo" [size]="15" />
              </button>
            </div>

            @if (studio.pendingCount() > 0) {
              <button
                type="button"
                id="btn-apply-burn"
                class="vl-btn-danger py-1.5 text-xs sm:text-sm"
                [disabled]="studio.busy()"
                (click)="studio.applyPendingChanges(false)"
                title="Permanently strip underlying text and images with MuPDF"
              >
                <vl-icon name="flame" [size]="15" />
                <span>Apply &amp; Burn</span>
                <span class="rounded-full bg-white/20 px-1.5 text-xs font-bold">{{ studio.pendingCount() }}</span>
              </button>
            }

            <button
              type="button"
              id="btn-export-pdf"
              class="vl-btn-primary py-1.5 text-xs sm:text-sm"
              [disabled]="studio.busy()"
              (click)="studio.exportPdf(true, false)"
              title="Apply pending edits and download clean PDF"
            >
              <vl-icon name="download" [size]="15" />
              <span class="hidden sm:inline">Export PDF</span>
            </button>
          }

          <button
            type="button"
            class="vl-round-btn h-8 w-8 px-0"
            (click)="theme.cycle()"
            [title]="'Theme: ' + theme.mode() + ' (click to switch)'"
            aria-label="Switch colour theme"
          >
            <vl-icon [name]="theme.dark() ? 'sun' : 'moon'" [size]="16" />
          </button>

          <button
            type="button"
            class="vl-round-btn h-8 w-8 px-0"
            [class.text-accent]="theme.highContrast()"
            (click)="theme.toggleContrast()"
            title="Toggle high contrast"
            aria-label="Toggle high contrast"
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
            <span class="font-semibold text-danger">Blackout mode</span>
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
            <span class="hidden text-ink-faint md:inline">Drag over any text or image to strip permanently</span>
          }

          @if (studio.activeTool() === 'erase') {
            <span class="font-semibold text-danger">True Erase mode</span>
            <span class="h-3.5 w-px bg-line"></span>
            <span>Drag over text, logos, or images to strip underlying glyphs &amp; pixels completely with no black box.</span>
          }

          @if (studio.activeTool() === 'text') {
            <span class="font-semibold text-accent">Text Editing</span>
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
            <span class="hidden text-ink-faint md:inline">Click existing text to edit in-place, or click blank space to add</span>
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

  protected readonly tools = RIBBON_TOOLS;
  protected readonly blackoutColors = BLACKOUT_COLORS;
  protected readonly exemptionPresets = EXEMPTION_PRESETS;

  protected setFont(font: string): void {
    if (font === 'Helv' || font === 'TiRo' || font === 'Cour') {
      this.studio.activeTextFont.set(font as PdfFontFamily);
    }
  }
}
