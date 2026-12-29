import { Injectable, WritableSignal, computed, inject, signal } from '@angular/core';
import { ToastService } from '../ui/toast.service';
import {
  DEFAULT_SANITIZE_OPTIONS,
  DocumentSummary,
  PageInfo,
  PagePlace,
  PdfFontFamily,
  PdfMetadata,
  PdfRect,
  RedactionMark,
  RedactionMode,
  SanitizeOptions,
  SearchMatch,
  TextDraft,
  TextEditItem,
  ToolMode,
  VerificationReport
} from './pdf-models';
import { rotateRect } from './rotate-rect';

interface HistorySnapshot {
  bytes: Uint8Array;
  redactions: RedactionMark[];
  textEdits: TextEditItem[];
  activePageIndex: number;
  redacted: boolean;
}

type EngineResult = { summary: DocumentSummary; bytes: Uint8Array };

const MAX_HISTORY = 25;
const SEARCH_PAGES = 16;

@Injectable({ providedIn: 'root' })
export class PdfStudioService {
  private readonly toast = inject(ToastService);

  private worker: Worker | null = null;
  private reqId = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  // Never changed in place, only replaced: history entries share it rather than each holding a copy of the file.
  private readonly currentBytes = signal<Uint8Array | null>(null);
  /** The bytes as last opened or exported. */
  private readonly keptBytes = signal<Uint8Array | null>(null);
  /** Whether a redaction has been applied to this document (it names the exported file). */
  private readonly redacted = signal(false);
  private searchRun = 0;

  // Core document signals
  readonly engineReady = signal(false);
  readonly busy = signal(false);
  readonly busyLabel = signal('');
  readonly filename = signal<string | null>(null);
  readonly summary = signal<DocumentSummary | null>(null);
  readonly activePageIndex = signal(0);
  readonly zoom = signal(1.2);
  /** How the zoom follows the window: up to the usual size, the page's width, the whole page, or not at all. */
  readonly fit = signal<'auto' | 'width' | 'page' | null>('auto');
  readonly activeTool = signal<ToolMode>('select');
  readonly sidebarOpen = signal(typeof window === 'undefined' || window.innerWidth >= 768);

  // Staged redactions & defaults
  readonly redactions = signal<RedactionMark[]>([]);
  readonly selectedRedactionId = signal<string | null>(null);
  readonly blackoutColor = signal('#000000');
  readonly blackoutLabel = signal('');

  // Staged text edits & defaults
  readonly textEdits = signal<TextEditItem[]>([]);
  readonly selectedTextEditId = signal<string | null>(null);
  readonly textDraft = signal<TextDraft | null>(null);
  readonly activeTextFont = signal<PdfFontFamily>('Helv');
  readonly activeTextSize = signal(12);
  readonly activeTextColor = signal('#1B2230');

  // Search-and-redact state
  readonly searchQuery = signal('');
  readonly searchRegex = signal(false);
  readonly searchCaseSensitive = signal(false);
  readonly searchMatches = signal<SearchMatch[]>([]);
  readonly searchBusy = signal(false);
  /** The reader's find bar, and the match it stands on. */
  readonly findOpen = signal(false);
  readonly findIndex = signal(0);
  readonly currentMatch = computed<SearchMatch | null>(() => (this.findOpen() ? (this.searchMatches()[this.findIndex()] ?? null) : null));

  // Metadata & sanitization state
  readonly sanitizeOptions = signal<SanitizeOptions>({ ...DEFAULT_SANITIZE_OPTIONS });
  /** Whether applying changes also scrubs the metadata: one choice for every Apply and Export button. */
  readonly scrubOnApply = signal(true);
  readonly lastVerification = signal<VerificationReport | null>(null);

  /** Counts versions of the document: what was drawn from an earlier one is out of date. */
  readonly version = signal(0);
  /** Counts changes to which pages there are and how they lie, after which a place on a page means something else. */
  readonly layoutVersion = signal(0);
  /** Where the reader was last asked to go; a new object each time. */
  readonly destination = signal<PagePlace | null>(null);
  /** A PDF waiting for its password. */
  readonly locked = signal<{ file: File; wrong: boolean } | null>(null);

  // History
  private readonly undoStack = signal<HistorySnapshot[]>([]);
  private readonly redoStack = signal<HistorySnapshot[]>([]);

  readonly hasDocument = computed(() => this.summary() !== null);
  readonly pages = computed<PageInfo[]>(() => this.summary()?.pages ?? []);
  readonly activePage = computed<PageInfo | null>(() => this.pages()[this.activePageIndex()] ?? null);
  readonly metadata = computed<PdfMetadata | null>(() => this.summary()?.metadata ?? null);
  readonly canUndo = computed(() => this.undoStack().length > 0);
  readonly canRedo = computed(() => this.redoStack().length > 0);
  readonly pendingCount = computed(() => this.redactions().length + this.textEdits().length);
  /** Work that closing the document would lose. */
  readonly unsaved = computed(() => this.pendingCount() > 0 || this.currentBytes() !== this.keptBytes());

  readonly outline = computed(() => this.summary()?.outline ?? []);

  readonly metadataIssueCount = computed(() => {
    const m = this.metadata();
    if (!m) return 0;
    let count = 0;
    if (m.title || m.author || m.subject || m.keywords || m.creator || m.producer) count++;
    if (m.hasXmp) count++;
    if (m.annotationCount > 0) count++;
    if (m.formFieldCount > 0) count++;
    if (m.embeddedFileCount > 0) count++;
    if (m.hasOutlines) count++;
    if (m.hasJavaScript) count++;
    return count;
  });

  constructor() {
    this.initWorker();
  }

  private initWorker(): void {
    if (typeof Worker === 'undefined') return;
    this.worker = new Worker(new URL('./pdf.worker', import.meta.url), { type: 'module' });
    this.worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string; code?: string }>) => {
      const { id, ok, result, error, code } = event.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(Object.assign(new Error(error || 'PDF engine error'), { code }));
    };
    this.worker.onerror = (err) => {
      console.error('MuPDF worker error:', err);
      this.toast.show('MuPDF engine failed to initialize.', 'danger');
    };
    this.callWorker<{ ready: boolean }>({ type: 'init' })
      .then(() => this.engineReady.set(true))
      .catch((err) => {
        console.error(err);
        this.toast.show(`Engine error: ${err.message}`, 'danger');
      });
  }

  callWorker<T>(command: unknown): Promise<T> {
    if (!this.worker) return Promise.reject(new Error('Web Worker is unavailable in this environment.'));
    const id = this.reqId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({ id, command });
    });
  }

  async openFile(file: File, password?: string): Promise<void> {
    await this.attempt('Opening PDF…', async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        const res = await this.callWorker<EngineResult>({ type: 'loadBytes', bytes, password });
        this.locked.set(null);
        this.resetSessionState(file.name, res.bytes, res.summary);
      } catch (err) {
        if ((err as { code?: string }).code !== 'password') throw err;
        this.locked.set({ file, wrong: password !== undefined });
        return;
      }
      if (password !== undefined) {
        this.toast.show('Unlocked. A copy you export will open without the password.', 'info', 6000);
      }
    });
  }

  async loadSample(): Promise<void> {
    await this.attempt('Making the sample PDF…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array; filename: string }>({
        type: 'loadSample'
      });
      this.resetSessionState(res.filename, new Uint8Array(res.bytes), res.summary);
      this.toast.show('Opened the sample. Read it, or try Redact and Edit text.', 'success');
    });
  }

  closeDocument(): void {
    this.searchRun++;
    this.findOpen.set(false);
    this.version.update((v) => v + 1);
    this.layoutVersion.update((v) => v + 1);
    this.currentBytes.set(null);
    this.keptBytes.set(null);
    this.redacted.set(false);
    this.searchQuery.set('');
    this.filename.set(null);
    this.summary.set(null);
    this.redactions.set([]);
    this.textEdits.set([]);
    this.searchMatches.set([]);
    this.lastVerification.set(null);
    this.undoStack.set([]);
    this.redoStack.set([]);
    this.activePageIndex.set(0);
  }

  setTool(tool: ToolMode): void {
    // Search shows the same matches in its own panel.
    if (tool === 'search') this.findOpen.set(false);
    else if (tool === 'pages' && this.findOpen()) this.closeFind();
    this.activeTool.set(tool);
  }

  /** Goes to a page, or a place on it (in points from its top). */
  selectPage(index: number, y = 0, reveal?: PdfRect): void {
    const count = this.summary()?.pageCount ?? 0;
    if (index < 0 || index >= count) return;
    this.activePageIndex.set(index);
    this.destination.set({ pageIndex: index, y, reveal });
  }

  /** Zooms to a size of the reader's choosing, which then stays whatever the window does. */
  setZoom(nextZoom: number): void {
    this.fit.set(null);
    this.applyZoom(nextZoom);
  }

  applyZoom(zoom: number): void {
    this.zoom.set(Math.round(Math.max(0.25, Math.min(4, zoom)) * 100) / 100);
  }

  // --- Find, as a reader does ---

  openFind(): void {
    if (this.activeTool() === 'pages') this.setTool('select');
    this.findOpen.set(true);
  }

  closeFind(): void {
    this.findOpen.set(false);
    this.searchRun++;
    this.searchBusy.set(false);
    this.searchMatches.set([]);
  }

  /** Steps to the next or previous match, round past the end. */
  stepFind(step: 1 | -1): void {
    const matches = this.searchMatches();
    if (matches.length === 0) return;
    this.showMatch((this.findIndex() + step + matches.length) % matches.length);
  }

  showMatch(index: number): void {
    const match = this.searchMatches()[index];
    if (!match) return;
    this.findIndex.set(index);
    this.selectPage(match.pageIndex, match.rect[1], match.rect);
  }

  // --- Staged Redactions (Blackout & Erase) ---

  addRedaction(rect: PdfRect, mode: RedactionMode, opts?: { source?: 'manual' | 'search'; matchedText?: string; pageIndex?: number }): RedactionMark {
    this.pushUndo();
    const mark: RedactionMark = {
      id: `red-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      pageIndex: opts?.pageIndex ?? this.activePageIndex(),
      rect,
      mode,
      colorHex: mode === 'blackout' ? this.blackoutColor() : '#FFFFFF',
      label: mode === 'blackout' ? this.blackoutLabel() : '',
      source: opts?.source ?? 'manual',
      matchedText: opts?.matchedText
    };
    this.redactions.update((list) => [...list, mark]);
    this.selectedRedactionId.set(mark.id);
    this.lastVerification.set(null);
    return mark;
  }

  updateRedaction(id: string, patch: Partial<Pick<RedactionMark, 'mode' | 'colorHex' | 'label' | 'rect'>>): void {
    this.pushUndo();
    this.redactions.update((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  removeRedaction(id: string): void {
    this.pushUndo();
    this.redactions.update((list) => list.filter((item) => item.id !== id));
    if (this.selectedRedactionId() === id) this.selectedRedactionId.set(null);
  }

  clearStagedRedactions(): void {
    if (this.redactions().length === 0) return;
    this.pushUndo();
    this.redactions.set([]);
    this.selectedRedactionId.set(null);
  }

  // --- Staged Text Edits ---

  addTextEdit(edit: Omit<TextEditItem, 'id'>): TextEditItem {
    this.pushUndo();
    const item: TextEditItem = {
      ...edit,
      id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    };
    this.textEdits.update((list) => [...list, item]);
    this.selectedTextEditId.set(item.id);
    this.lastVerification.set(null);
    return item;
  }

  updateTextEdit(id: string, patch: Partial<Omit<TextEditItem, 'id'>>): void {
    this.pushUndo();
    this.textEdits.update((list) => list.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  removeTextEdit(id: string): void {
    this.pushUndo();
    this.textEdits.update((list) => list.filter((item) => item.id !== id));
    if (this.selectedTextEditId() === id) this.selectedTextEditId.set(null);
  }

  // --- Search-and-Redact ---

  async runSearch(query?: string, regex?: boolean, caseSensitive?: boolean, silent = false): Promise<void> {
    if (!this.hasDocument()) return;
    const q = query !== undefined ? query : this.searchQuery();
    const isRegex = regex !== undefined ? regex : this.searchRegex();
    const isCase = caseSensitive !== undefined ? caseSensitive : this.searchCaseSensitive();
    this.searchQuery.set(q);
    this.searchRegex.set(isRegex);
    this.searchCaseSensitive.set(isCase);

    // A later search, or closing the document, takes over from this one.
    const run = ++this.searchRun;
    this.findIndex.set(0);
    if (!q.trim()) {
      this.searchMatches.set([]);
      this.searchBusy.set(false);
      return;
    }

    this.searchBusy.set(true);
    try {
      // A few pages at a time, so that pages are still drawn while a long document is searched.
      const count = this.pages().length;
      const matches: SearchMatch[] = [];
      for (let from = 0; from < count; from += SEARCH_PAGES) {
        const found = await this.callWorker<SearchMatch[]>({
          type: 'search',
          query: q,
          regex: isRegex,
          caseSensitive: isCase,
          fromPage: from,
          toPage: from + SEARCH_PAGES
        });
        if (run !== this.searchRun) return;
        matches.push(...found);
      }
      // Shown only once whole: Blackout all must never act on part of them.
      this.searchMatches.set(matches);
      if (matches.length === 0 && !silent) {
        this.toast.show('No matches found in this document.', 'info');
      }
    } catch (err) {
      if (run !== this.searchRun) return;
      this.searchMatches.set([]);
      if (!silent) this.toast.show((err as Error).message, 'danger');
    } finally {
      if (run === this.searchRun) this.searchBusy.set(false);
    }
  }

  stageMatchesForRedaction(matches: SearchMatch[], mode: RedactionMode): void {
    // A match already staged is not staged twice.
    const fresh = matches.filter(
      (m) => !this.redactions().some((r) => r.pageIndex === m.pageIndex && r.rect.every((v, i) => v === m.rect[i]))
    );
    if (fresh.length === 0) {
      if (matches.length > 0) this.toast.show('Already staged.', 'info');
      return;
    }
    this.pushUndo();
    const newMarks: RedactionMark[] = fresh.map((m, idx) => ({
      id: `red-s-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      pageIndex: m.pageIndex,
      rect: m.rect,
      mode,
      colorHex: mode === 'blackout' ? this.blackoutColor() : '#FFFFFF',
      label: mode === 'blackout' ? this.blackoutLabel() : '',
      source: 'search',
      matchedText: m.text,
      textRects: m.textRects
    }));
    this.redactions.update((list) => [...list, ...newMarks]);
    this.lastVerification.set(null);
    this.toast.show(
      `Staged ${newMarks.length} ${newMarks.length === 1 ? 'mark' : 'marks'}. Nothing is removed until you apply.`,
      'success'
    );
  }

  // --- Permanent Burn-In (True Redaction + Baked Text Edits) ---

  /** Applies everything staged. Returns what the check found, or null if nothing was applied. */
  async applyPendingChanges(): Promise<VerificationReport | null> {
    if (!this.hasDocument()) return null;
    const redactions = this.redactions();
    const textEdits = this.textEdits();
    if (redactions.length === 0 && textEdits.length === 0) {
      this.toast.show('Nothing is staged to apply.', 'info');
      return null;
    }

    let report: VerificationReport | null = null;
    await this.change('Applying changes…', async () => {
      const res = await this.callWorker<EngineResult & { verification: VerificationReport }>({
        type: 'applyEdits',
        redactions,
        textEdits,
        sanitize: this.scrubOnApply() ? this.sanitizeOptions() : undefined
      });
      this.accept(res);
      if (redactions.length > 0) this.redacted.set(true);
      // Only those sent: one drawn while this ran is still waiting.
      this.redactions.update((list) => list.filter((r) => !redactions.includes(r)));
      this.textEdits.update((list) => list.filter((e) => !textEdits.includes(e)));
      this.selectedRedactionId.set(null);
      this.selectedTextEditId.set(null);
      if (redactions.length > 0 || !res.verification.verified) this.lastVerification.set(res.verification);
      report = res.verification;

      if (!res.verification.verified) {
        this.toast.show('Applied, but the check found something left. See the panel on the right.', 'danger', 6000);
      } else {
        this.toast.show(redactions.length > 0 ? 'Applied and checked. The content is gone from the file.' : 'Changes applied.', 'success', 4800);
      }
    });
    return report;
  }

  // --- Page Management ---

  async rotatePage(pageIndex: number, deltaDegrees: 90 | -90): Promise<void> {
    if (this.textEdits().some((e) => e.pageIndex === pageIndex)) {
      this.toast.show('Apply or remove the text staged on this page before turning it.', 'info');
      return;
    }
    const page = this.pages()[pageIndex];
    if (!page) return;
    await this.change('Rotating page…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'rotatePage', pageIndex, deltaDegrees }), true);
      // Staged marks turn with the page, to stay on what they were drawn over.
      const turn = (r: PdfRect) => rotateRect(r, deltaDegrees, page.width, page.height);
      this.redactions.update((list) =>
        list.map((r) => (r.pageIndex === pageIndex ? { ...r, rect: turn(r.rect), textRects: r.textRects?.map(turn) } : r))
      );
    });
  }

  async movePage(fromIndex: number, toIndex: number): Promise<void> {
    const count = this.summary()?.pageCount ?? 0;
    if (fromIndex < 0 || toIndex < 0 || fromIndex >= count || toIndex >= count || fromIndex === toIndex) return;
    const order = Array.from({ length: count }, (_, i) => i);
    const [moved] = order.splice(fromIndex, 1);
    order.splice(toIndex, 0, moved);

    await this.change('Moving page…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'reorderPages', newOrder: order }), true);
      this.remapStagedPages((page) => order.indexOf(page));
      // Whichever page was open stays open.
      this.selectPage(order.indexOf(this.activePageIndex()));
    });
  }

  async duplicatePage(pageIndex: number): Promise<void> {
    await this.change('Duplicating page…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'duplicatePage', pageIndex }), true);
      this.remapStagedPages((page) => (page > pageIndex ? page + 1 : page));
      // The copy holds the same content, so it gets the same marks.
      const copy = <T extends { id: string; pageIndex: number }>(list: T[]): T[] => [
        ...list,
        ...list.filter((x) => x.pageIndex === pageIndex).map((x) => ({ ...x, id: `${x.id}-copy-${Date.now()}`, pageIndex: pageIndex + 1 }))
      ];
      this.redactions.update(copy);
      this.textEdits.update(copy);
      this.selectPage(pageIndex + 1);
      this.toast.show(`Duplicated page ${pageIndex + 1}.`, 'success');
    });
  }

  async deletePage(pageIndex: number): Promise<void> {
    if ((this.summary()?.pageCount ?? 0) <= 1) {
      this.toast.show('A PDF must keep at least one page.', 'danger');
      return;
    }
    await this.change('Deleting page…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'deletePage', pageIndex }), true);
      this.remapStagedPages((page) => (page === pageIndex ? -1 : page > pageIndex ? page - 1 : page));
      const last = this.pages().length - 1;
      const page = this.activePageIndex();
      this.selectPage(Math.min(page > pageIndex ? page - 1 : page, last));
      this.toast.show(`Deleted page ${pageIndex + 1}.`, 'info');
    });
  }

  async insertBlankPage(afterIndex?: number): Promise<void> {
    const idx = afterIndex ?? this.activePageIndex();
    await this.change('Inserting blank page…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'insertBlankPage', afterIndex: idx }), true);
      this.remapStagedPages((page) => (page > idx ? page + 1 : page));
      this.selectPage(idx + 1);
      this.toast.show('Inserted a blank page.', 'success');
    });
  }

  async mergePdfFile(file: File): Promise<void> {
    await this.change(`Merging ${file.name}…`, async () => {
      const otherBytes = new Uint8Array(await file.arrayBuffer());
      const res = await this.callWorker<EngineResult & { addedPages: number }>({ type: 'mergePdf', otherBytes });
      this.accept(res, true);
      this.toast.show(`Added ${res.addedPages} ${res.addedPages === 1 ? 'page' : 'pages'} from ${file.name}.`, 'success');
    });
  }

  async extractPage(pageIndex: number): Promise<void> {
    if ([...this.redactions(), ...this.textEdits()].some((x) => x.pageIndex === pageIndex)) {
      this.toast.show('This page has changes staged. Apply them first, or the copy would still hold the original content.', 'danger', 6000);
      return;
    }
    await this.attempt(`Extracting page ${pageIndex + 1}…`, async () => {
      const bytes = await this.callWorker<Uint8Array>({
        type: 'extractPages',
        pageIndices: [pageIndex]
      });
      const base = (this.filename() ?? 'document.pdf').replace(/\.pdf$/i, '');
      this.triggerDownload(new Uint8Array(bytes), `${base}-page-${pageIndex + 1}.pdf`);
      this.toast.show(`Downloaded page ${pageIndex + 1}.`, 'success');
    });
  }

  // --- Metadata Editing & Scrubbing ---

  async saveMetadataFields(fields: Partial<Pick<PdfMetadata, 'title' | 'author' | 'subject' | 'keywords' | 'creator' | 'producer'>>): Promise<void> {
    await this.change('Saving metadata…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'updateMetadata', fields }));
      this.toast.show('Metadata saved.', 'success');
    });
  }

  async scrubAllMetadata(): Promise<void> {
    await this.change('Scrubbing metadata…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'scrubMetadata', options: this.sanitizeOptions() }));
      this.toast.show('The selected metadata is gone from the file.', 'success');
    });
  }

  // --- Export ---

  async exportPdf(): Promise<void> {
    if (!this.hasDocument() || this.busy()) return;
    if (this.pendingCount() > 0) {
      const report = await this.applyPendingChanges();
      if (!report) return;
      if (!report.verified) {
        this.toast.show('Not exported: the check found something left. See the panel, then export again if you accept it.', 'danger', 8000);
        return;
      }
    }
    const bytes = this.currentBytes();
    if (!bytes) return;
    const base = (this.filename() ?? 'document.pdf').replace(/\.pdf$/i, '');
    const outName = `${base}-${this.redacted() ? 'redacted' : 'edited'}.pdf`;
    this.triggerDownload(bytes, outName);
    this.keptBytes.set(bytes);
    this.toast.show(`Exported ${outName}`, 'success');
  }

  /** Opens the browser's own print window on the document as it stands. */
  printPdf(): void {
    const bytes = this.currentBytes();
    if (!bytes || this.busy()) return;
    if (this.pendingCount() > 0) {
      this.toast.show('Apply or remove what is staged before printing: a printout would still show the original.', 'danger', 6000);
      return;
    }
    if (navigator.pdfViewerEnabled === false) {
      this.toast.show('This browser cannot print a PDF from a page. Export it, and print it from the app that opens it.', 'info', 7000);
      return;
    }
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
    document.getElementById('print-frame')?.remove();
    const frame = document.createElement('iframe');
    frame.id = 'print-frame';
    frame.title = 'Printing';
    frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    frame.onload = () => {
      try {
        frame.contentWindow!.focus();
        frame.contentWindow!.print();
      } catch {
        // A browser that keeps its PDF viewer to itself: open the file there, to print from it.
        window.open(url, '_blank', 'noopener');
      }
    };
    frame.src = url;
    document.body.appendChild(frame);
    // Long enough for the print window to have read it, however long it is left open.
    window.setTimeout(() => URL.revokeObjectURL(url), 10 * 60 * 1000);
  }

  // --- Undo / Redo ---

  async undo(): Promise<void> {
    await this.step(this.undoStack, this.redoStack);
  }

  async redo(): Promise<void> {
    await this.step(this.redoStack, this.undoStack);
  }

  /** Takes the last entry of one history and puts where we are now on the other. */
  private async step(from: WritableSignal<HistorySnapshot[]>, to: WritableSignal<HistorySnapshot[]>): Promise<void> {
    const snap = from().at(-1);
    const now = this.snapshot();
    if (!snap || !now || this.busy()) return;
    if (snap.bytes !== now.bytes) {
      const restored = await this.attempt('Restoring…', async () => {
        const before = this.pages();
        const { summary } = await this.callWorker<EngineResult>({ type: 'loadBytes', bytes: snap.bytes });
        // Undoing a redaction leaves the pages where they are; undoing a move or a turn does not.
        const samePages =
          before.length === summary.pages.length &&
          before.every((p, i) => p.width === summary.pages[i].width && p.rotation === summary.pages[i].rotation) &&
          snap.activePageIndex === this.activePageIndex();
        this.accept({ summary, bytes: snap.bytes }, !samePages);
        this.restore(snap);
        if (!samePages) this.selectPage(snap.activePageIndex);
        await this.afterChange();
      });
      if (!restored) return;
    } else {
      this.restore(snap);
      if (snap.activePageIndex !== now.activePageIndex) this.selectPage(snap.activePageIndex);
    }
    from.update((list) => list.slice(0, -1));
    to.update((list) => [...list.slice(-(MAX_HISTORY - 1)), now]);
  }

  private snapshot(): HistorySnapshot | null {
    const bytes = this.currentBytes();
    if (!bytes) return null;
    return {
      bytes,
      redactions: this.redactions(),
      textEdits: this.textEdits(),
      activePageIndex: this.activePageIndex(),
      redacted: this.redacted()
    };
  }

  private restore(snap: HistorySnapshot): void {
    this.redactions.set(snap.redactions);
    this.textEdits.set(snap.textEdits);
    this.activePageIndex.set(snap.activePageIndex);
    this.redacted.set(snap.redacted);
  }

  private pushUndo(): void {
    const snap = this.snapshot();
    if (!snap) return;
    this.undoStack.update((list) => [...list.slice(-(MAX_HISTORY - 1)), snap]);
    this.redoStack.set([]);
  }

  /** Moves staged work to its page's new number; a page given -1 has gone, and its staged work with it. */
  private remapStagedPages(newIndex: (page: number) => number): void {
    const move = <T extends { pageIndex: number }>(list: T[]): T[] =>
      list.map((x) => ({ ...x, pageIndex: newIndex(x.pageIndex) })).filter((x) => x.pageIndex >= 0);
    this.redactions.update(move);
    this.textEdits.update(move);
  }

  /** Takes on the engine's new version of the document. An earlier check no longer describes it. */
  private accept(res: EngineResult, pagesMoved = false): void {
    this.currentBytes.set(res.bytes);
    this.summary.set(res.summary);
    this.version.update((v) => v + 1);
    if (pagesMoved) this.layoutVersion.update((v) => v + 1);
    this.lastVerification.set(null);
  }

  /** Search results hold places on pages, so they are found again whenever the pages change. */
  private async afterChange(): Promise<void> {
    if (this.searchMatches().length > 0 || this.searchBusy()) {
      this.searchMatches.set([]);
      await this.runSearch(undefined, undefined, undefined, true);
    }
  }

  /** One change to the document, which undo takes back. A change that fails leaves no undo step behind. */
  private async change(label: string, fn: () => Promise<void>): Promise<void> {
    if (this.busy()) return;
    const undo = this.undoStack();
    const redo = this.redoStack();
    this.pushUndo();
    const before = this.currentBytes();
    const done = await this.attempt(label, async () => {
      await fn();
      await this.afterChange();
    });
    if (!done && this.currentBytes() === before) {
      this.undoStack.set(undo);
      this.redoStack.set(redo);
    }
  }

  /** Runs one thing at a time, showing what it is and, if it fails, why. */
  private async attempt(label: string, fn: () => Promise<void>): Promise<boolean> {
    if (this.busy()) return false;
    this.busy.set(true);
    this.busyLabel.set(label);
    try {
      await fn();
      return true;
    } catch (err) {
      this.toast.show(err instanceof Error ? err.message : String(err), 'danger', 6000);
      return false;
    } finally {
      this.busy.set(false);
      this.busyLabel.set('');
    }
  }

  private resetSessionState(filename: string, bytes: Uint8Array, summary: DocumentSummary): void {
    this.searchRun++;
    this.findOpen.set(false);
    this.searchBusy.set(false);
    this.activeTool.set('select');
    this.version.update((v) => v + 1);
    this.layoutVersion.update((v) => v + 1);
    this.filename.set(filename);
    this.currentBytes.set(bytes);
    this.keptBytes.set(bytes);
    this.redacted.set(false);
    this.summary.set(summary);
    this.activePageIndex.set(0);
    this.destination.set({ pageIndex: 0, y: 0 });
    this.fit.set('auto');
    this.redactions.set([]);
    this.textEdits.set([]);
    this.selectedRedactionId.set(null);
    this.selectedTextEditId.set(null);
    this.searchMatches.set([]);
    this.searchQuery.set('');
    this.lastVerification.set(null);
    this.undoStack.set([]);
    this.redoStack.set([]);
  }

  private triggerDownload(bytes: Uint8Array, filename: string): void {
    const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
