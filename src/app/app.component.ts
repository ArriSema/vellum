import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, effect, inject, signal, viewChild } from '@angular/core';
import { canPickFiles, droppedHandles, onLaunchedWith, pickFiles } from './engine/file-access';
import { OpenFile, PdfStudioService } from './engine/pdf-worker.service';
import { ACCEPTED, inOrder } from './engine/source-files';
import { RecoveryService } from './engine/recovery.service';
import { AppInstallService } from './ui/app-install.service';
import { IconComponent } from './ui/icon/icon.component';
import { LogoComponent } from './ui/logo.component';
import { ThemeService } from './ui/theme.service';
import { ToastHostComponent } from './ui/toast-host.component';
import { NotesPanelComponent } from './editor/notes-panel.component';
import { SignatureDialogComponent } from './editor/signature-dialog.component';
import { BatchDialogComponent } from './workspace/batch-dialog.component';
import { ExportDialogComponent } from './workspace/export-dialog.component';
import { MetadataPanelComponent } from './workspace/metadata-panel.component';
import { PageOrganizerComponent } from './workspace/page-organizer.component';
import { PageRailComponent } from './workspace/page-rail.component';
import { PdfCanvasComponent } from './workspace/pdf-canvas.component';
import { QueuePanelComponent } from './workspace/queue-panel.component';
import { RibbonBarComponent } from './workspace/ribbon-bar.component';
import { SearchPanelComponent } from './workspace/search-panel.component';
import { TitleBarComponent } from './workspace/title-bar.component';

@Component({
  selector: 'vl-root',
  standalone: true,
  imports: [
    IconComponent,
    LogoComponent,
    TitleBarComponent,
    RibbonBarComponent,
    PageRailComponent,
    PageOrganizerComponent,
    PdfCanvasComponent,
    SearchPanelComponent,
    MetadataPanelComponent,
    NotesPanelComponent,
    QueuePanelComponent,
    SignatureDialogComponent,
    ExportDialogComponent,
    BatchDialogComponent,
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
      <!-- Hidden file inputs for opening and adding files -->
      <input
        #openFileInput
        type="file"
        multiple
        [accept]="accepted"
        class="hidden"
        (change)="onOpenFileSelected($event)"
      />
      <input
        #mergeFileInput
        type="file"
        multiple
        [accept]="accepted"
        class="hidden"
        (change)="onMergeFileSelected($event)"
      />

      <input #makeFileInput type="file" multiple [accept]="accepted" class="hidden" (change)="onMakeFileSelected($event)" />

      @if (!studio.fullScreen()) {
        <vl-title-bar (openFileRequested)="triggerOpenFile()" (openHome)="studio.goHome()" (closeRequested)="closeFile($event)" />
        @if (studio.hasDocument()) {
          <vl-ribbon-bar (addFilesRequested)="triggerMergeFile()" (makePdfRequested)="triggerMakeFile()" />
        }
      }

      <!-- Main Frame: Sidebar on warm canvas + Floating Rounded White Panel -->
      <main class="flex min-h-0 flex-1 overflow-hidden" [class]="studio.fullScreen() ? '' : 'px-2.5 pb-2.5'">
        @if (!studio.hasDocument()) {
          <!-- Welcome / Dropzone inside the floating panel -->
          <section class="vl-panel flex flex-1 flex-col items-center overflow-y-auto p-6 sm:p-10">
            <div class="my-auto flex w-full max-w-2xl flex-col items-center text-center">
              <vl-logo variant="mark" [size]="56" class="mb-5" />

              <h1 class="font-display text-title text-ink">
                Read, edit and redact PDFs
              </h1>
              <p class="mt-3 max-w-xl text-base leading-relaxed text-ink-soft">
                Open a PDF to read, search, copy from and print it, edit it, and remove what should not be shared for good.
                It all happens in your browser: your documents never leave this device.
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
                  <vl-icon name="upload_file" [size]="18" />
                  <span>Open PDF</span>
                </button>

                <button
                  type="button"
                  id="btn-load-sample"
                  class="vl-btn-secondary px-5 py-2.5 text-sm"
                  [disabled]="studio.busy()"
                  (click)="studio.loadSample()"
                >
                  <vl-icon name="description" [size]="18" />
                  <span>Try the sample</span>
                </button>
              </div>

              <p class="mt-3 text-xs text-ink-faint">
                Each PDF has its own tab, and several pictures make one PDF. You can also drop files anywhere here.
              </p>

              <div class="mt-3 flex flex-wrap items-center justify-center gap-2">
                <button type="button" id="btn-make-pdf" class="vl-btn text-xs" [disabled]="studio.busy()" (click)="triggerMakeFile()">
                  <vl-icon name="picture_as_pdf" [size]="16" />
                  Make one PDF of several files
                </button>
                <button type="button" id="btn-batch" class="vl-btn text-xs" (click)="studio.batching.set(true)">
                  <vl-icon name="dynamic_feed" [size]="16" />
                  Convert several files
                </button>
              </div>

              @if (recovery.left().length > 0) {
                <section class="mt-7 w-full rounded-2xl border border-accent/40 bg-accent-soft/40 p-4 text-left" aria-labelledby="left-title">
                  <h2 id="left-title" class="flex items-center gap-2 font-display text-sm font-semibold text-ink">
                    <vl-icon name="history" [size]="18" />
                    Unsaved work
                  </h2>
                  <p class="mt-0.5 text-xs leading-5 text-ink-soft">Kept on this device when its window closed.</p>
                  <ul class="mt-2 flex flex-col gap-2">
                    @for (work of recovery.left(); track work.id) {
                      <li class="flex flex-wrap items-center gap-2 text-sm">
                        <span class="min-w-0 flex-1 truncate font-medium text-ink">{{ work.filename }}</span>
                        <span class="text-xs text-ink-faint">{{ when(work.savedAt) }}</span>
                        <button type="button" class="vl-btn-primary py-1 text-xs" [disabled]="studio.busy()" (click)="recovery.resume(work.id)">
                          Carry on
                        </button>
                        <button
                          type="button"
                          class="vl-btn-secondary py-1 text-xs"
                          (click)="recovery.discard(work.id)"
                          [attr.aria-label]="'Delete the kept copy of ' + work.filename"
                        >
                          Delete
                        </button>
                      </li>
                    }
                  </ul>
                </section>
              }

              <!-- What Vellum does, in Lattice's tinted panel of white tiles -->
              <div class="vl-bento mt-9 w-full p-3 text-left">
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div class="vl-tile flex items-start gap-3 p-4">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-danger-soft text-danger">
                      <vl-icon name="ink_marker" [size]="18" />
                    </div>
                    <div>
                      <h2 class="font-display text-sm font-semibold text-ink">Redact for good</h2>
                      <p class="mt-0.5 text-xs leading-5 text-ink-soft">
                        Take out text and image pixels, one place at a time or every phone number, ID or name at once.
                      </p>
                    </div>
                  </div>

                  <div class="vl-tile flex items-start gap-3 p-4">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <vl-icon name="ink_highlighter" [size]="18" />
                    </div>
                    <div>
                      <h2 class="font-display text-sm font-semibold text-ink">Fill in and mark up</h2>
                      <p class="mt-0.5 text-xs leading-5 text-ink-soft">
                        Complete forms, highlight, and comment. Other PDF readers can open and change what you add.
                      </p>
                    </div>
                  </div>

                  <div class="vl-tile flex items-start gap-3 p-4">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <vl-icon name="text_fields" [size]="18" />
                    </div>
                    <div>
                      <h2 class="font-display text-sm font-semibold text-ink">Edit and sign</h2>
                      <p class="mt-0.5 text-xs leading-5 text-ink-soft">
                        Click a line to change its words, in the document's own font where it can be. Add text, and sign.
                      </p>
                    </div>
                  </div>

                  <div class="vl-tile flex items-start gap-3 p-4">
                    <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ok-soft text-ok">
                      <vl-icon name="verified_user" [size]="18" />
                    </div>
                    <div>
                      <h2 class="font-display text-sm font-semibold text-ink">Pages and metadata</h2>
                      <p class="mt-0.5 text-xs leading-5 text-ink-soft">
                        Join PDFs and photos, reorder, rotate or delete pages, and scrub author details, comments, bookmarks and attachments.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div class="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs text-ink-soft">
                <label class="flex cursor-pointer items-center gap-2" title="Deleted as soon as the work is saved, exported or closed">
                  <input
                    #keepBox
                    type="checkbox"
                    class="h-4 w-4 accent-accent"
                    [checked]="recovery.on()"
                    (change)="recovery.setOn(keepBox.checked)"
                  />
                  Keep a copy of unsaved work on this device
                </label>
                @if (app.offer()) {
                  <button type="button" class="vl-btn-secondary py-1 text-xs" (click)="app.install()">
                    <vl-icon name="download" [size]="14" />
                    Install Vellum
                  </button>
                }
              </div>
            </div>
          </section>
        } @else {
          <!-- Collapsible Left Page Rail on the warm canvas -->
          @if (studio.sidebarOpen() && studio.activeTool() !== 'pages' && !studio.fullScreen()) {
            <vl-page-rail />
          }

          <!-- Main Floating Rounded White Panel -->
          <div class="vl-panel flex min-w-0 flex-1 flex-col overflow-hidden md:flex-row" [style.border-radius]="studio.fullScreen() ? '0' : null">
            <!-- Center Stage: either Page Organizer or Interactive PDF Canvas -->
            <div class="relative min-h-0 min-w-0 flex-1 overflow-hidden">
              @if (studio.activeTool() === 'pages') {
                <vl-page-organizer (mergeRequested)="triggerMergeFile()" />
              } @else {
                <vl-pdf-canvas />
              }
            </div>

            <!-- Contextual inspector: at the right, or below the page on a phone (not while only reading) -->
            @if (inspecting() && !studio.fullScreen()) {
              <aside
                class="flex h-2/5 w-full flex-none flex-col border-t border-line/70 bg-surface md:h-auto md:w-80 md:border-l md:border-t-0"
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
                    @if (reviewing()) {
                      <vl-notes-panel />
                    } @else {
                      <vl-queue-panel />
                    }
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
          <vl-icon name="upload_file" [size]="40" class="text-accent" />
          <p class="mt-3 font-display text-xl font-bold text-accent">{{ studio.activeTool() === 'pages' && studio.hasDocument() ? 'Drop to add to the end' : 'Drop to open' }}</p>
          <p class="mt-1 text-sm text-ink-soft">PDFs and pictures. They stay on this device.</p>
        </div>
      }

      <!-- Subtle floating busy indicator -->
      @if (studio.busy()) {
        <div
          class="fixed bottom-16 left-1/2 z-40 -translate-x-1/2 whitespace-nowrap flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-xs font-medium text-ink shadow-lg"
          role="status"
        >
          <span class="h-2.5 w-2.5 rounded-full bg-accent"></span>
          <span>{{ studio.busyLabel() || 'Working…' }}</span>
          @if (studio.stoppable()) {
            <button type="button" class="font-semibold text-accent" (click)="studio.stopReading()">Stop</button>
          }
        </div>
      }

      <!-- Asked before work that has not been exported is lost -->
      <dialog #leaveDialog class="vl-dialog" aria-labelledby="leave-title" (close)="answerLeave()">
        <div class="px-6 py-5">
          <h2 id="leave-title" class="text-base font-bold">Close without saving?</h2>
          <p class="mt-1 text-sm text-ink-soft">Your changes to {{ leaving()?.name }} have not been saved or exported, and will be lost.</p>
        </div>
        <footer class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
          <button type="button" class="vl-btn-secondary" (click)="leaveDialog.close()">Keep working</button>
          <button type="button" class="vl-btn-danger" (click)="leaveDialog.close('discard')">Close and lose them</button>
        </footer>
      </dialog>

      <!-- Asked before the only copy of something is written over -->
      <dialog #overwriteDialog class="vl-dialog" aria-labelledby="overwrite-title" (close)="studio.answerOverwriting(overwriteDialog.returnValue === 'save')">
        <div class="px-6 py-5">
          <h2 id="overwrite-title" class="break-words text-base font-bold">Save over {{ studio.handle()?.name }}?</h2>
          @for (reason of studio.overwriting(); track reason) {
            <p class="mt-1 text-sm text-ink-soft">
              @switch (reason) {
                @case ('redacted') {
                  What you have redacted will be gone from this file too. To keep the original, export a copy instead.
                }
                @case ('unlocked') {
                  The file will no longer ask for a password.
                }
                @case ('changed') {
                  Something else has changed this file since you opened it, and those changes will be lost.
                }
              }
            </p>
          }
        </div>
        <footer class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
          <button type="button" class="vl-btn-secondary" (click)="overwriteDialog.close()">Cancel</button>
          <button type="button" class="vl-btn-danger" (click)="overwriteDialog.close('save')">Save over it</button>
        </footer>
      </dialog>

      <vl-signature-dialog />
      <vl-export-dialog />
      <vl-batch-dialog />

      <!-- A PDF that needs a password -->
      <dialog #passwordDialog class="vl-dialog" aria-labelledby="password-title" (close)="studio.dropLocked(); passwordBox.value = ''">
        <form (submit)="unlock($event, passwordBox)">
          <div class="px-6 py-5">
            <h2 id="password-title" class="text-base font-bold">This PDF needs a password</h2>
            <p class="mb-3 mt-1 break-words text-sm text-ink-soft">
              {{ studio.locked()?.file?.name }} is unlocked on this device, and the password is not kept.
            </p>
            <input
              #passwordBox
              id="pdf-password"
              type="password"
              class="vl-input"
              aria-label="Password"
              placeholder="Password"
              autocomplete="off"
              [attr.aria-invalid]="studio.locked()?.wrong"
              aria-describedby="password-wrong"
            />
            <p id="password-wrong" class="mt-2 min-h-5 text-sm text-danger" role="alert">
              {{ studio.locked()?.wrong ? 'That password does not open this PDF.' : '' }}
            </p>
          </div>
          <footer class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
            <button type="button" class="vl-btn-secondary" (click)="passwordDialog.close()">Cancel</button>
            <button type="submit" class="vl-btn-primary" [disabled]="studio.busy()">Open</button>
          </footer>
        </form>
      </dialog>

      <vl-toast-host />
    </div>
  `
})
export class AppComponent {
  protected readonly studio = inject(PdfStudioService);
  protected readonly accepted = ACCEPTED;
  // Ensure ThemeService initializes immediately on app bootstrap
  private readonly _theme = inject(ThemeService);

  protected readonly recovery = inject(RecoveryService);
  protected readonly app = inject(AppInstallService);

  private readonly openFileInput = viewChild<ElementRef<HTMLInputElement>>('openFileInput');
  private readonly mergeFileInput = viewChild<ElementRef<HTMLInputElement>>('mergeFileInput');
  private readonly leaveDialog = viewChild.required<ElementRef<HTMLDialogElement>>('leaveDialog');
  private readonly makeFileInput = viewChild<ElementRef<HTMLInputElement>>('makeFileInput');
  /** The file whose tab is being closed with work in it. */
  protected readonly leaving = signal<OpenFile | null>(null);
  protected readonly draggingFile = signal(false);

  private readonly passwordDialog = viewChild.required<ElementRef<HTMLDialogElement>>('passwordDialog');

  /** Reading needs no panel beside the page, unless something is staged or a check has just been made. */
  protected readonly inspecting = computed(() => {
    const tool = this.studio.activeTool();
    if (['blackout', 'erase', 'search', 'metadata'].includes(tool)) return true;
    if (tool === 'pages') return false;
    return this.reviewing() || this.studio.pendingCount() > 0 || this.studio.lastVerification() !== null;
  });

  /** Marking up shows what mark-up there is. */
  protected readonly reviewing = computed(
    () => ['highlight', 'underline', 'strikeout', 'comment'].includes(this.studio.activeTool()) && this.studio.notes().length > 0
  );

  private readonly overwriteDialog = viewChild.required<ElementRef<HTMLDialogElement>>('overwriteDialog');

  constructor() {
    onLaunchedWith((handles) => void this.studio.openHandles(handles));
    effect(() => {
      const wanted = this.studio.fullScreen();
      const root = document.documentElement;
      // Where the browser has no full screen, as on an iPhone, everything but the page still goes.
      if (wanted && !document.fullscreenElement) void root.requestFullscreen?.().catch(() => undefined);
      else if (!wanted && document.fullscreenElement) void document.exitFullscreen();
    });
    effect(() => {
      if (!this.studio.hasDocument()) this.studio.fullScreen.set(false);
    });
    effect(() => {
      const dialog = this.overwriteDialog().nativeElement;
      if (this.studio.overwriting() && !dialog.open) {
        dialog.returnValue = '';
        dialog.showModal();
      }
    });
    effect(() => {
      const dialog = this.passwordDialog().nativeElement;
      const locked = this.studio.locked();
      if (locked && !dialog.open) dialog.showModal();
      else if (!locked && dialog.open) dialog.close();
    });
  }

  protected unlock(event: Event, box: HTMLInputElement): void {
    event.preventDefault();
    const locked = this.studio.locked();
    if (!locked) return;
    const password = box.value;
    box.value = '';
    box.focus();
    void this.studio.openFile(locked.file, password, locked.handle);
  }

  protected when(time: number): string {
    return new Date(time).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  protected async triggerOpenFile(): Promise<void> {
    if (!canPickFiles()) {
      this.openFileInput()?.nativeElement.click();
      return;
    }
    const handles = await pickFiles().catch(() => []);
    await this.studio.openHandles(handles);
  }

  protected triggerMergeFile(): void {
    this.mergeFileInput()?.nativeElement.click();
  }

  protected triggerMakeFile(): void {
    this.makeFileInput()?.nativeElement.click();
  }

  /** Closes a file, asking first if work in it would be lost. */
  protected closeFile(id: string): void {
    const file = this.studio.openFileTabs().find((f) => f.id === id);
    if (!file || this.studio.busy()) return;
    if (!file.unsaved) return void this.studio.closeFile(id);
    this.leaving.set(file);
    const dialog = this.leaveDialog().nativeElement;
    dialog.returnValue = '';
    dialog.showModal();
  }

  protected answerLeave(): void {
    const file = this.leaving();
    if (file && this.leaveDialog().nativeElement.returnValue === 'discard') void this.studio.closeFile(file.id);
  }

  @HostListener('document:fullscreenchange')
  protected onFullScreenChange(): void {
    if (!document.fullscreenElement) this.studio.fullScreen.set(false);
  }

  @HostListener('window:beforeunload', ['$event'])
  protected onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.studio.anyUnsaved()) event.preventDefault();
  }

  protected onOpenFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    void this.studio.openFiles(files);
  }

  protected onMakeFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    void this.studio.joinFiles(inOrder(files));
  }

  protected onMergeFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    input.value = '';
    void this.studio.addFiles(files);
  }

  protected onDragOver(event: DragEvent): void {
    if (!event.dataTransfer?.types.includes('Files')) return;
    event.preventDefault();
    this.draggingFile.set(true);
  }

  protected onDragLeave(event: DragEvent): void {
    // Leaving for somewhere outside this window, not for another part of the page.
    if (!event.relatedTarget) {
      this.draggingFile.set(false);
    }
  }

  protected async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.draggingFile.set(false);
    const files = [...(event.dataTransfer?.files ?? [])];
    // Asked for before anything else is waited for, while the drop still holds them.
    const handles = await droppedHandles(event);
    if (this.studio.hasDocument() && this.studio.activeTool() === 'pages') void this.studio.addFiles(files);
    else if (handles) void this.studio.openHandles(handles);
    else void this.studio.openFiles(files);
  }

  @HostListener('window:keydown', ['$event'])
  protected onKeyDown(event: KeyboardEvent): void {
    if (!this.studio.hasDocument() || document.querySelector('dialog[open]')) return;
    const target = event.target as HTMLElement | null;
    const inInput =
      target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      const search = this.studio.activeTool() === 'search';
      if (!search) this.studio.openFind();
      window.setTimeout(() => {
        const box = document.getElementById(search ? 'search-redact-input' : 'find-input') as HTMLInputElement | null;
        box?.focus();
        box?.select();
      }, 30);
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      // A field still being typed in is written to the document as it is left.
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      void this.studio.save();
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'p') {
      event.preventDefault();
      void this.studio.printPdf();
      return;
    }

    if (event.key === 'F3' && this.studio.findOpen()) {
      event.preventDefault();
      this.studio.stepFind(event.shiftKey ? -1 : 1);
      return;
    }

    if (event.key === 'Escape' && this.studio.findOpen()) {
      this.studio.closeFind();
      return;
    }

    if (event.key === 'Escape' && this.studio.fullScreen()) {
      this.studio.fullScreen.set(false);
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
      const field = this.studio.fieldInHand();
      if (field) {
        event.preventDefault();
        void this.studio.deleteField(field);
        return;
      }
      const selRed = this.studio.selectedRedactionId();
      if (selRed) {
        event.preventDefault();
        this.studio.removeRedaction(selRed);
        return;
      }
      const signature = this.studio.selectedSignatureId();
      if (signature) {
        event.preventDefault();
        this.studio.removeSignature(signature);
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
