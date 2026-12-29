import { ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { PdfStudioService } from './engine/pdf-worker.service';
import { IconComponent } from './ui/icon.component';
import { LogoComponent } from './ui/logo.component';
import { ThemeService } from './ui/theme.service';
import { ToastHostComponent } from './ui/toast-host.component';
import { MetadataPanelComponent } from './workspace/metadata-panel.component';
import { PageOrganizerComponent } from './workspace/page-organizer.component';
import { PageRailComponent } from './workspace/page-rail.component';
import { PdfCanvasComponent } from './workspace/pdf-canvas.component';
import { QueuePanelComponent } from './workspace/queue-panel.component';
import { RibbonBarComponent } from './workspace/ribbon-bar.component';
import { SearchPanelComponent } from './workspace/search-panel.component';

@Component({
  selector: 'vl-root',
  standalone: true,
  imports: [
    IconComponent,
    LogoComponent,
    RibbonBarComponent,
    PageRailComponent,
    PageOrganizerComponent,
    PdfCanvasComponent,
    SearchPanelComponent,
    MetadataPanelComponent,
    QueuePanelComponent,
    ToastHostComponent
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="relative flex h-screen w-screen flex-col overflow-hidden bg-canvas text-ink"
      (dragover)="onDragOver($event)"
      (dragleave)="onDragLeave($event)"
      (drop)="onDrop($event)"
    >
      <!-- Hidden file inputs for opening & merging PDFs -->
      <input
        #openFileInput
        type="file"
        accept="application/pdf,.pdf"
        class="hidden"
        (change)="onOpenFileSelected($event)"
      />
      <input
        #mergeFileInput
        type="file"
        accept="application/pdf,.pdf"
        class="hidden"
        (change)="onMergeFileSelected($event)"
      />

      <!-- Top Header & Minimalistic Ribbon -->
      <vl-ribbon-bar
        (openFileRequested)="triggerOpenFile()"
        (openHome)="onHomeClick()"
      />

      <!-- Main Frame: Sidebar on warm canvas + Floating Rounded White Panel -->
      <main class="flex min-h-0 flex-1 overflow-hidden px-2.5 pb-2.5 pt-1">
        @if (!studio.hasDocument()) {
          <!-- Welcome / Dropzone inside the floating panel -->
          <section class="vl-panel flex flex-1 flex-col items-center justify-center overflow-y-auto p-6 sm:p-10">
            <div class="flex w-full max-w-2xl flex-col items-center text-center">
              <vl-logo variant="mark" [size]="52" class="mb-5 shadow-md rounded-[14px]" />

              <h1 class="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
                True PDF redaction &amp; editing
              </h1>
              <p class="mt-3 max-w-xl text-base leading-relaxed text-ink-soft">
                Permanently strip sensitive text, intersecting image pixels, and hidden metadata using
                <span class="font-medium text-ink">MuPDF WebAssembly</span> — completely offline in your browser.
                Your documents never leave this device.
              </p>

              <!-- Primary actions -->
              <div class="mt-7 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  id="btn-open-pdf"
                  class="vl-btn-primary px-6 py-2.5 text-sm"
                  [disabled]="studio.busy()"
                  (click)="triggerOpenFile()"
                >
                  <vl-icon name="upload" [size]="18" />
                  <span>Open PDF</span>
                </button>

                <button
                  type="button"
                  id="btn-load-sample"
                  class="vl-btn-secondary px-5 py-2.5 text-sm"
                  [disabled]="studio.busy()"
                  (click)="studio.loadSample()"
                >
                  <vl-icon name="sparkles" [size]="17" />
                  <span>Try Confidential Sample PDF</span>
                </button>
              </div>

              <p class="mt-3 text-xs text-ink-faint">
                Or drop any <span class="font-mono">.pdf</span> file anywhere in this window
              </p>

              <!-- Calm Lattice-style Bento overview of core tools -->
              <div class="vl-bento mt-9 w-full p-3 text-left">
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div class="vl-tile flex items-start gap-3 p-4">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-danger-soft text-danger">
                      <vl-icon name="blackout" [size]="18" />
                    </div>
                    <div>
                      <h2 class="font-display text-sm font-semibold text-ink">Blackout &amp; Erase</h2>
                      <p class="mt-0.5 text-xs leading-5 text-ink-soft">
                        Irreversibly strip underlying glyphs, vectors, and image pixels — burn a solid labeled box or erase cleanly.
                      </p>
                    </div>
                  </div>

                  <div class="vl-tile flex items-start gap-3 p-4">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <vl-icon name="search" [size]="18" />
                    </div>
                    <div>
                      <h2 class="font-display text-sm font-semibold text-ink">Search &amp; Redact</h2>
                      <p class="mt-0.5 text-xs leading-5 text-ink-soft">
                        Find exact phrases, regex, or PII presets (emails, IDs, cards, phones) across every page and redact in one click.
                      </p>
                    </div>
                  </div>

                  <div class="vl-tile flex items-start gap-3 p-4">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <vl-icon name="text" [size]="18" />
                    </div>
                    <div>
                      <h2 class="font-display text-sm font-semibold text-ink">In-Place Text Editing</h2>
                      <p class="mt-0.5 text-xs leading-5 text-ink-soft">
                        Click existing lines to replace text directly in the PDF stream, or place new text blocks with font &amp; size controls.
                      </p>
                    </div>
                  </div>

                  <div class="vl-tile flex items-start gap-3 p-4">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ok-soft text-ok">
                      <vl-icon name="shield-check" [size]="18" />
                    </div>
                    <div>
                      <h2 class="font-display text-sm font-semibold text-ink">Pages &amp; Metadata Scrubber</h2>
                      <p class="mt-0.5 text-xs leading-5 text-ink-soft">
                        Reorder, rotate, merge, or delete pages, then scrub Info fields, XMP streams, annotations, and revision history.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        } @else {
          <!-- Collapsible Left Page Rail on the warm canvas -->
          @if (studio.sidebarOpen() && studio.activeTool() !== 'pages') {
            <vl-page-rail (mergeRequested)="triggerMergeFile()" />
          }

          <!-- Main Floating Rounded White Panel -->
          <div class="vl-panel flex min-w-0 flex-1 overflow-hidden">
            <!-- Center Stage: either Page Organizer or Interactive PDF Canvas -->
            <div class="relative min-w-0 flex-1 overflow-hidden">
              @if (studio.activeTool() === 'pages') {
                <vl-page-organizer (mergeRequested)="triggerMergeFile()" />
              } @else {
                <vl-pdf-canvas />
              }
            </div>

            <!-- Contextual Right Inspector (only when not in full-bleed Page Organizer) -->
            @if (studio.activeTool() !== 'pages') {
              <aside
                class="hidden w-80 flex-none flex-col border-l border-line/70 bg-surface md:flex"
                aria-label="Tool inspector"
              >
                @switch (studio.activeTool()) {
                  @case ('search') {
                    <vl-search-panel />
                  }
                  @case ('metadata') {
                    <vl-metadata-panel />
                  }
                  @default {
                    <vl-queue-panel />
                  }
                }
              </aside>
            }
          </div>
        }
      </main>

      <!-- Drag-and-drop overlay -->
      @if (draggingFile()) {
        <div
          class="pointer-events-none fixed inset-3 z-50 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-accent bg-accent-soft/90 backdrop-blur-sm"
        >
          <vl-icon name="upload" [size]="40" class="text-accent" />
          <p class="mt-3 font-display text-xl font-bold text-accent">Drop PDF to open in Vellum</p>
          <p class="mt-1 text-sm text-ink-soft">Processed 100% locally via MuPDF WASM</p>
        </div>
      }

      <!-- Subtle floating busy indicator -->
      @if (studio.busy()) {
        <div
          class="fixed right-5 top-16 z-40 flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-xs font-medium text-ink shadow-lg"
          role="status"
        >
          <span class="h-2.5 w-2.5 animate-pulse rounded-full bg-accent"></span>
          <span>{{ studio.busyLabel() || 'Working…' }}</span>
        </div>
      }

      <vl-toast-host />
    </div>
  `
})
export class AppComponent {
  protected readonly studio = inject(PdfStudioService);
  // Ensure ThemeService initializes immediately on app bootstrap
  private readonly _theme = inject(ThemeService);

  private readonly openFileInput = viewChild<ElementRef<HTMLInputElement>>('openFileInput');
  private readonly mergeFileInput = viewChild<ElementRef<HTMLInputElement>>('mergeFileInput');
  protected readonly draggingFile = signal(false);

  protected triggerOpenFile(): void {
    this.openFileInput()?.nativeElement.click();
  }

  protected triggerMergeFile(): void {
    this.mergeFileInput()?.nativeElement.click();
  }

  protected onHomeClick(): void {
    if (this.studio.hasDocument()) {
      this.studio.closeDocument();
    }
  }

  protected onOpenFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      void this.studio.openFile(file);
    }
  }

  protected onMergeFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      void this.studio.mergePdfFile(file);
    }
  }

  protected onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.draggingFile.set(true);
  }

  protected onDragLeave(event: DragEvent): void {
    if (event.currentTarget === event.target) {
      this.draggingFile.set(false);
    }
  }

  protected onDrop(event: DragEvent): void {
    event.preventDefault();
    this.draggingFile.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf'))) {
      void this.studio.openFile(file);
    }
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    if (!this.studio.hasDocument()) return;
    const target = event.target as HTMLElement | null;
    const inInput =
      target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      this.studio.setTool('search');
      window.setTimeout(() => document.getElementById('search-redact-input')?.focus(), 30);
      return;
    }

    if (inInput) return;

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) void this.studio.redo();
      else void this.studio.undo();
      return;
    }

    if (event.key === 'Delete' || event.key === 'Backspace') {
      const selRed = this.studio.selectedRedactionId();
      if (selRed) {
        event.preventDefault();
        this.studio.removeRedaction(selRed);
        return;
      }
      const selTxt = this.studio.selectedTextEditId();
      if (selTxt) {
        event.preventDefault();
        this.studio.removeTextEdit(selTxt);
      }
    }
  }
}
