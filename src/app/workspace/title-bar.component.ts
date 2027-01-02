import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, output } from '@angular/core';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent, IconName } from '../ui/icon/icon.component';
import { LogoComponent } from '../ui/logo.component';
import { ThemeService } from '../ui/theme.service';

const THEME_ICONS = { system: 'brightness_auto', light: 'light_mode', dark: 'dark_mode' } as const;
const THEME_LABELS = { system: 'Theme: as the device', light: 'Theme: light', dark: 'Theme: dark' };

/** The top row: the files open, and what is done to the one in front as a whole. */
@Component({
  selector: 'vl-title-bar',
  standalone: true,
  imports: [IconComponent, LogoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block flex-none' },
  template: `
    <header class="flex items-center gap-2 px-3 pb-2 pt-2.5">
      @if (studio.hasDocument()) {
        <button
          type="button"
          class="vl-icon-btn"
          (click)="studio.sidebarOpen.set(!studio.sidebarOpen())"
          [attr.aria-label]="studio.sidebarOpen() ? 'Hide page rail' : 'Show page rail'"
          [attr.aria-pressed]="studio.sidebarOpen()"
          title="Pages and bookmarks"
        >
          <vl-icon name="dock_to_right" [size]="18" />
        </button>
      }
      <button type="button" class="flex flex-none items-center rounded-full px-1 py-1 transition-opacity hover:opacity-85" (click)="openHome.emit()" title="Vellum">
        <vl-logo [size]="24" [class]="studio.openFileTabs().length > 0 ? 'hidden lg:inline-flex' : ''" />
        @if (studio.openFileTabs().length > 0) {
          <vl-logo variant="mark" [size]="24" class="lg:hidden" />
        }
      </button>

      @if (studio.openFileTabs().length > 0) {
        <nav class="vl-file-tabs flex min-w-0 items-center gap-1 overflow-x-auto py-0.5 max-sm:flex-1" aria-label="Open files">
          @for (file of studio.openFileTabs(); track file.id) {
            @let front = file.id === studio.activeId();
            <div
              class="group flex h-8 flex-none items-center rounded-full pr-1 text-[0.8125rem] font-medium transition-colors"
              [class]="front ? 'bg-surface text-ink shadow-sm' : 'text-ink-soft hover:bg-ink/[0.05] hover:text-ink'"
              [attr.data-file]="file.name"
            >
              <button
                type="button"
                class="flex h-full min-w-0 items-center gap-2 rounded-full pl-3 pr-1"
                [attr.aria-current]="front ? 'true' : null"
                [title]="file.name + (file.unsaved ? ' (not saved yet)' : '')"
                [disabled]="studio.busy() && !front"
                (click)="studio.showFile(file.id)"
                (auxclick)="$event.button === 1 && closeRequested.emit(file.id)"
              >
                <vl-icon name="description" [size]="16" class="text-ink-soft max-sm:hidden" />
                <span class="truncate" [class]="several() ? 'max-w-[7.5rem] xl:max-w-[10rem]' : 'max-w-[9rem] sm:max-w-[16rem]'">{{ file.name }}</span>
                @if (file.unsaved) {
                  <span class="h-[7px] w-[7px] flex-none rounded-full bg-accent"><span class="sr-only">Not saved yet</span></span>
                }
              </button>
              <button
                type="button"
                class="vl-icon-btn h-[1.375rem] w-[1.375rem]"
                [disabled]="studio.busy()"
                (click)="closeRequested.emit(file.id)"
                title="Close"
                [attr.aria-label]="'Close ' + file.name"
              >
                <vl-icon name="close" [size]="14" />
              </button>
            </div>
          }
        </nav>
        <button type="button" id="btn-open-another" class="vl-round-btn w-8 px-0" [disabled]="studio.busy()" (click)="openFileRequested.emit()" title="Open another PDF or picture" aria-label="Open another PDF or picture">
          <vl-icon name="add" [size]="18" />
        </button>
      } @else {
        <span class="vl-pill hidden flex-none bg-accent-soft text-accent sm:inline-flex">
          <vl-icon name="lock" [size]="14" />
          Stays on this device
        </span>
      }
      <span class="flex-1 max-sm:hidden"></span>

      @if (studio.hasDocument()) {
        <button
          type="button"
          id="btn-find"
          class="flex h-8 flex-none items-center gap-2 rounded-full bg-surface px-2 text-[0.8125rem] text-ink-faint shadow-sm transition-colors hover:text-ink xl:w-64 xl:px-3"
          (click)="studio.openFind()"
          title="Find (Ctrl+F)"
          aria-label="Find"
        >
          <vl-icon name="search" [size]="16" class="text-ink-soft" />
          <span class="hidden xl:inline">Search this document</span>
          <kbd class="ml-auto hidden font-mono text-[0.6875rem] xl:inline">Ctrl F</kbd>
        </button>
        <div class="hidden flex-none items-center rounded-full bg-surface shadow-sm md:flex">
          <button type="button" class="vl-icon-btn" [disabled]="!studio.canUndo() || studio.busy()" (click)="studio.undo()" title="Undo (Ctrl+Z)" aria-label="Undo">
            <vl-icon name="undo" [size]="16" />
          </button>
          <button type="button" class="vl-icon-btn" [disabled]="!studio.canRedo() || studio.busy()" (click)="studio.redo()" title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
            <vl-icon name="redo" [size]="16" />
          </button>
        </div>
        @if (studio.handle()) {
          <button
            type="button"
            id="btn-save"
            class="vl-round-btn w-8 px-0"
            [disabled]="studio.busy() || !studio.unsaved()"
            (click)="studio.save()"
            [title]="'Save to ' + studio.handle()!.name + ' (Ctrl+S)'"
            aria-label="Save"
          >
            <vl-icon name="save" [size]="16" />
          </button>
        }
        @if (studio.pendingCount() > 0) {
          <button
            type="button"
            id="btn-apply-burn"
            class="h-8 flex-none py-0 text-sm max-sm:px-3"
            [class]="studio.redactions().length > 0 ? 'vl-btn-danger' : 'vl-btn-primary'"
            [disabled]="studio.busy()"
            (click)="studio.applyPendingChanges()"
            [title]="studio.redactions().length > 0 ? 'Remove everything marked from the file for good' : 'Draw everything staged into the page'"
          >
            <vl-icon name="done_all" [size]="16" class="max-sm:hidden" />
            <span>Apply</span>
            <span class="rounded-full bg-surface/20 px-1.5 text-xs font-bold">{{ studio.pendingCount() }}</span>
          </button>
        }
        <button
          type="button"
          id="btn-export-pdf"
          class="vl-btn-primary h-8 flex-none py-0 text-sm max-sm:min-w-11 max-sm:px-0"
          [disabled]="studio.busy()"
          (click)="studio.exportPdf()"
          title="Apply anything staged, check it, and download a copy"
        >
          <vl-icon name="download" [size]="16" />
          <span class="sr-only whitespace-nowrap sm:not-sr-only">Export PDF</span>
        </button>
      }

      <div class="flex flex-none items-center gap-2" [class]="studio.hasDocument() ? 'max-md:hidden' : ''">
        <button type="button" class="vl-round-btn w-8 px-0" (click)="theme.cycle()" [title]="themeLabel()" [attr.aria-label]="themeLabel() + '. Change theme'">
          <vl-icon [name]="themeIcon()" [size]="16" />
        </button>
        <button
          type="button"
          class="vl-round-btn w-8 px-0"
          [class.text-accent]="theme.highContrast()"
          (click)="theme.toggleContrast()"
          title="Toggle high contrast"
          [attr.aria-pressed]="theme.highContrast()"
          aria-label="High contrast"
        >
          <vl-icon name="contrast" [size]="16" />
        </button>
      </div>
    </header>
  `
})
export class TitleBarComponent {
  protected readonly studio = inject(PdfStudioService);
  protected readonly theme = inject(ThemeService);

  readonly openFileRequested = output<void>();
  readonly openHome = output<void>();
  readonly closeRequested = output<string>();

  protected readonly several = computed(() => this.studio.openFileTabs().length > 1);
  protected readonly themeIcon = computed<IconName>(() => THEME_ICONS[this.theme.mode()]);
  protected readonly themeLabel = computed(() => THEME_LABELS[this.theme.mode()]);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    // The file in front may be one whose tab was out of sight.
    afterRenderEffect(() => {
      this.studio.activeId();
      host.querySelector('[aria-current]')?.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
}
