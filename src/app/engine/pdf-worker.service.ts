import { Injectable, computed, inject, signal } from '@angular/core';
import { ToastService } from '../ui/toast.service';
import {
  DEFAULT_SANITIZE_OPTIONS,
  DocumentSummary,
  PageInfo,
  PageStructure,
  PdfFontFamily,
  PdfMetadata,
  PdfRect,
  RedactionMark,
  RedactionMode,
  SanitizeOptions,
  SearchMatch,
  TextEditItem,
  ToolMode,
  VerificationReport
} from './pdf-models';

interface HistorySnapshot {
  bytes: Uint8Array;
  redactions: RedactionMark[];
  textEdits: TextEditItem[];
  activePageIndex: number;
}

const MAX_HISTORY = 25;

@Injectable({ providedIn: 'root' })
export class PdfStudioService {
  private readonly toast = inject(ToastService);

  private worker: Worker | null = null;
  private reqId = 1;
  private readonly pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private currentBytes: Uint8Array | null = null;
  private renderGeneration = 0;

  // Core document signals
  readonly engineReady = signal(false);
  readonly busy = signal(false);
  readonly busyLabel = signal('');
  readonly filename = signal<string | null>(null);
  readonly summary = signal<DocumentSummary | null>(null);
  readonly activePageIndex = signal(0);
  readonly zoom = signal(1.2);
  readonly activeTool = signal<ToolMode>('blackout');
  readonly sidebarOpen = signal(true);
  readonly inspectorOpen = signal(true);

  // Staged redactions & defaults
  readonly redactions = signal<RedactionMark[]>([]);
  readonly selectedRedactionId = signal<string | null>(null);
  readonly blackoutColor = signal('#000000');
  readonly blackoutLabel = signal('');

  // Staged text edits & defaults
  readonly textEdits = signal<TextEditItem[]>([]);
  readonly selectedTextEditId = signal<string | null>(null);
  readonly activeTextFont = signal<PdfFontFamily>('Helv');
  readonly activeTextSize = signal(12);
  readonly activeTextColor = signal('#1B2230');

  // Search-and-redact state
  readonly searchQuery = signal('');
  readonly searchRegex = signal(false);
  readonly searchCaseSensitive = signal(false);
  readonly searchMatches = signal<SearchMatch[]>([]);
  readonly searchBusy = signal(false);

  // Metadata & sanitization state
  readonly sanitizeOptions = signal<SanitizeOptions>({ ...DEFAULT_SANITIZE_OPTIONS });
  readonly lastVerification = signal<VerificationReport | null>(null);

  // Rendered images & extracted structure
  readonly activePageImageUrl = signal<string | null>(null);
  readonly activePageRenderSize = signal<{ width: number; height: number } | null>(null);
  readonly activePageStructure = signal<PageStructure | null>(null);
  readonly thumbnails = signal<Record<number, string>>({});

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

  readonly activePageRedactions = computed(() =>
    this.redactions().filter((r) => r.pageIndex === this.activePageIndex())
  );
  readonly activePageTextEdits = computed(() =>
    this.textEdits().filter((e) => e.pageIndex === this.activePageIndex())
  );
  readonly activePageSearchMatches = computed(() =>
    this.searchMatches().filter((m) => m.pageIndex === this.activePageIndex())
  );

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
    this.worker.onmessage = (event: MessageEvent<{ id: number; ok: boolean; result?: unknown; error?: string }>) => {
      const { id, ok, result, error } = event.data;
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || 'PDF engine error'));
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

  private callWorker<T>(command: unknown): Promise<T> {
    if (!this.worker) return Promise.reject(new Error('Web Worker is unavailable in this environment.'));
    const id = this.reqId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.worker!.postMessage({ id, command });
    });
  }

  async openFile(file: File): Promise<void> {
    await this.withBusy('Opening PDF in MuPDF…', async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const summary = await this.callWorker<DocumentSummary>({ type: 'loadBytes', bytes });
      this.resetSessionState(file.name, bytes, summary);
      await this.refreshActivePageAndThumbnails();
      this.toast.show(`Opened ${file.name} (${summary.pageCount} ${summary.pageCount === 1 ? 'page' : 'pages'})`, 'success');
    });
  }

  async loadSample(): Promise<void> {
    await this.withBusy('Generating sample confidential PDF…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array; filename: string }>({
        type: 'loadSample'
      });
      this.resetSessionState(res.filename, new Uint8Array(res.bytes), res.summary);
      await this.refreshActivePageAndThumbnails();
      this.toast.show('Loaded confidential sample PDF — try Blackout, Erase, or Search & Redact.', 'success');
    });
  }

  closeDocument(): void {
    this.clearImageUrls();
    this.currentBytes = null;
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
    this.activeTool.set(tool);
    if (tool === 'search' || tool === 'metadata' || tool === 'blackout' || tool === 'erase' || tool === 'text') {
      this.inspectorOpen.set(true);
    }
    if (tool === 'pages') {
      this.sidebarOpen.set(true);
    }
  }

  async selectPage(index: number): Promise<void> {
    const count = this.summary()?.pageCount ?? 0;
    if (index < 0 || index >= count) return;
    if (index === this.activePageIndex() && this.activePageImageUrl()) return;
    this.activePageIndex.set(index);
    this.selectedRedactionId.set(null);
    this.selectedTextEditId.set(null);
    await this.renderActivePage();
  }

  async setZoom(nextZoom: number): Promise<void> {
    const clamped = Math.round(Math.max(0.5, Math.min(2.6, nextZoom)) * 100) / 100;
    if (clamped === this.zoom()) return;
    this.zoom.set(clamped);
    await this.renderActivePage();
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

    if (!q.trim()) {
      this.searchMatches.set([]);
      return;
    }

    this.searchBusy.set(true);
    try {
      const matches = await this.callWorker<SearchMatch[]>({
        type: 'search',
        query: q,
        regex: isRegex,
        caseSensitive: isCase
      });
      this.searchMatches.set(matches);
      if (matches.length === 0 && !silent) {
        this.toast.show('No matches found in this document.', 'info');
      }
    } catch (err) {
      this.toast.show((err as Error).message, 'danger');
    } finally {
      this.searchBusy.set(false);
    }
  }

  stageMatchesForRedaction(matches: SearchMatch[], mode: RedactionMode): void {
    if (matches.length === 0) return;
    this.pushUndo();
    const newMarks: RedactionMark[] = matches.map((m, idx) => ({
      id: `red-s-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      pageIndex: m.pageIndex,
      rect: m.rect,
      mode,
      colorHex: mode === 'blackout' ? this.blackoutColor() : '#FFFFFF',
      label: mode === 'blackout' ? this.blackoutLabel() : '',
      source: 'search',
      matchedText: m.text
    }));
    this.redactions.update((list) => [...list, ...newMarks]);
    this.lastVerification.set(null);
    this.toast.show(
      `Staged ${newMarks.length} ${mode === 'blackout' ? 'Blackout' : 'Erase'} ${newMarks.length === 1 ? 'mark' : 'marks'} — click Apply & Burn to permanently strip.`,
      'success'
    );
  }

  // --- Permanent Burn-In (True Redaction + Baked Text Edits) ---

  async applyPendingChanges(alsoScrubMetadata = false): Promise<VerificationReport | null> {
    if (!this.hasDocument()) return null;
    const redactions = this.redactions();
    const textEdits = this.textEdits();
    if (redactions.length === 0 && textEdits.length === 0 && !alsoScrubMetadata) {
      this.toast.show('No pending redactions or text edits to apply.', 'info');
      return null;
    }

    this.pushUndo();
    return this.withBusy('Permanently stripping content with MuPDF WASM…', async () => {
      const res = await this.callWorker<{
        summary: DocumentSummary;
        bytes: Uint8Array;
        verification: VerificationReport;
      }>({
        type: 'applyEdits',
        redactions,
        textEdits,
        sanitize: alsoScrubMetadata ? this.sanitizeOptions() : undefined
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      this.redactions.set([]);
      this.textEdits.set([]);
      this.selectedRedactionId.set(null);
      this.selectedTextEditId.set(null);
      this.lastVerification.set(res.verification);
      if (this.searchQuery().trim()) {
        await this.runSearch(undefined, undefined, undefined, true);
      }
      await this.refreshActivePageAndThumbnails();

      if (res.verification.verified) {
        this.toast.show('True redaction verified — underlying text, pixels, and objects permanently removed.', 'success', 4800);
      } else {
        this.toast.show('Applied changes, but verification flagged remaining text in a region.', 'danger', 5000);
      }
      return res.verification;
    });
  }

  // --- Page Management ---

  async rotatePage(pageIndex: number, deltaDegrees: 90 | -90): Promise<void> {
    this.pushUndo();
    await this.withBusy('Rotating page…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array }>({
        type: 'rotatePage',
        pageIndex,
        deltaDegrees
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      await this.refreshActivePageAndThumbnails();
    });
  }

  async movePage(fromIndex: number, toIndex: number): Promise<void> {
    const count = this.summary()?.pageCount ?? 0;
    if (fromIndex < 0 || toIndex < 0 || fromIndex >= count || toIndex >= count || fromIndex === toIndex) return;
    this.pushUndo();
    const order = Array.from({ length: count }, (_, i) => i);
    const [moved] = order.splice(fromIndex, 1);
    order.splice(toIndex, 0, moved);

    await this.withBusy('Reordering pages…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array }>({
        type: 'reorderPages',
        newOrder: order
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      this.remapStagedPages(order);
      if (this.activePageIndex() === fromIndex) this.activePageIndex.set(toIndex);
      await this.refreshActivePageAndThumbnails();
    });
  }

  async duplicatePage(pageIndex: number): Promise<void> {
    this.pushUndo();
    await this.withBusy('Duplicating page…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array }>({
        type: 'duplicatePage',
        pageIndex
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      this.redactions.update((list) =>
        list.map((r) => (r.pageIndex > pageIndex ? { ...r, pageIndex: r.pageIndex + 1 } : r))
      );
      this.textEdits.update((list) =>
        list.map((e) => (e.pageIndex > pageIndex ? { ...e, pageIndex: e.pageIndex + 1 } : e))
      );
      this.activePageIndex.set(pageIndex + 1);
      await this.refreshActivePageAndThumbnails();
      this.toast.show(`Duplicated page ${pageIndex + 1}.`, 'success');
    });
  }

  async deletePage(pageIndex: number): Promise<void> {
    if ((this.summary()?.pageCount ?? 0) <= 1) {
      this.toast.show('A PDF must contain at least one page.', 'danger');
      return;
    }
    this.pushUndo();
    await this.withBusy('Deleting page…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array }>({
        type: 'deletePage',
        pageIndex
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      this.redactions.update((list) =>
        list
          .filter((r) => r.pageIndex !== pageIndex)
          .map((r) => (r.pageIndex > pageIndex ? { ...r, pageIndex: r.pageIndex - 1 } : r))
      );
      this.textEdits.update((list) =>
        list
          .filter((e) => e.pageIndex !== pageIndex)
          .map((e) => (e.pageIndex > pageIndex ? { ...e, pageIndex: e.pageIndex - 1 } : e))
      );
      const nextActive = Math.min(this.activePageIndex(), res.summary.pageCount - 1);
      this.activePageIndex.set(nextActive);
      await this.refreshActivePageAndThumbnails();
      this.toast.show(`Deleted page ${pageIndex + 1}.`, 'info');
    });
  }

  async insertBlankPage(afterIndex?: number): Promise<void> {
    const idx = afterIndex ?? this.activePageIndex();
    this.pushUndo();
    await this.withBusy('Inserting blank page…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array }>({
        type: 'insertBlankPage',
        afterIndex: idx
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      this.redactions.update((list) =>
        list.map((r) => (r.pageIndex > idx ? { ...r, pageIndex: r.pageIndex + 1 } : r))
      );
      this.textEdits.update((list) =>
        list.map((e) => (e.pageIndex > idx ? { ...e, pageIndex: e.pageIndex + 1 } : e))
      );
      this.activePageIndex.set(idx + 1);
      await this.refreshActivePageAndThumbnails();
      this.toast.show('Inserted blank page.', 'success');
    });
  }

  async mergePdfFile(file: File): Promise<void> {
    this.pushUndo();
    await this.withBusy(`Merging ${file.name}…`, async () => {
      const otherBytes = new Uint8Array(await file.arrayBuffer());
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array; addedPages: number }>({
        type: 'mergePdf',
        otherBytes
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      await this.refreshActivePageAndThumbnails();
      this.toast.show(`Appended ${res.addedPages} ${res.addedPages === 1 ? 'page' : 'pages'} from ${file.name}.`, 'success');
    });
  }

  async extractPage(pageIndex: number): Promise<void> {
    await this.withBusy(`Extracting page ${pageIndex + 1}…`, async () => {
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
    this.pushUndo();
    await this.withBusy('Updating PDF metadata…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array }>({
        type: 'updateMetadata',
        fields
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      this.toast.show('Saved document metadata.', 'success');
    });
  }

  async scrubAllMetadata(): Promise<void> {
    this.pushUndo();
    await this.withBusy('Scrubbing metadata, XMP, and hidden objects…', async () => {
      const res = await this.callWorker<{ summary: DocumentSummary; bytes: Uint8Array }>({
        type: 'scrubMetadata',
        options: this.sanitizeOptions()
      });
      this.currentBytes = new Uint8Array(res.bytes);
      this.summary.set(res.summary);
      await this.refreshActivePageAndThumbnails();
      this.toast.show('Metadata and hidden data permanently scrubbed.', 'success');
    });
  }

  // --- Export ---

  async exportPdf(applyPendingFirst = true, scrubMetadata = false): Promise<void> {
    if (!this.hasDocument()) return;
    if (applyPendingFirst && (this.pendingCount() > 0 || scrubMetadata)) {
      await this.applyPendingChanges(scrubMetadata);
    }
    if (!this.currentBytes) return;
    const base = (this.filename() ?? 'document.pdf').replace(/\.pdf$/i, '');
    const outName = `${base}-redacted.pdf`;
    this.triggerDownload(this.currentBytes, outName);
    this.toast.show(`Exported ${outName}`, 'success');
  }

  // --- Undo / Redo ---

  async undo(): Promise<void> {
    const stack = this.undoStack();
    if (stack.length === 0 || !this.currentBytes) return;
    const prev = stack[stack.length - 1];
    const currentSnap: HistorySnapshot = {
      bytes: new Uint8Array(this.currentBytes),
      redactions: structuredClone(this.redactions()),
      textEdits: structuredClone(this.textEdits()),
      activePageIndex: this.activePageIndex()
    };
    this.undoStack.set(stack.slice(0, -1));
    this.redoStack.update((list) => [...list.slice(-(MAX_HISTORY - 1)), currentSnap]);
    await this.restoreSnapshot(prev);
  }

  async redo(): Promise<void> {
    const stack = this.redoStack();
    if (stack.length === 0 || !this.currentBytes) return;
    const next = stack[stack.length - 1];
    const currentSnap: HistorySnapshot = {
      bytes: new Uint8Array(this.currentBytes),
      redactions: structuredClone(this.redactions()),
      textEdits: structuredClone(this.textEdits()),
      activePageIndex: this.activePageIndex()
    };
    this.redoStack.set(stack.slice(0, -1));
    this.undoStack.update((list) => [...list.slice(-(MAX_HISTORY - 1)), currentSnap]);
    await this.restoreSnapshot(next);
  }

  private pushUndo(): void {
    if (!this.currentBytes) return;
    const snap: HistorySnapshot = {
      bytes: new Uint8Array(this.currentBytes),
      redactions: structuredClone(this.redactions()),
      textEdits: structuredClone(this.textEdits()),
      activePageIndex: this.activePageIndex()
    };
    this.undoStack.update((list) => [...list.slice(-(MAX_HISTORY - 1)), snap]);
    this.redoStack.set([]);
  }

  private async restoreSnapshot(snap: HistorySnapshot): Promise<void> {
    const bytesChanged = !this.currentBytes || !bytesEqual(this.currentBytes, snap.bytes);
    this.redactions.set(snap.redactions);
    this.textEdits.set(snap.textEdits);
    this.activePageIndex.set(snap.activePageIndex);
    if (bytesChanged) {
      await this.withBusy('Restoring snapshot…', async () => {
        const summary = await this.callWorker<DocumentSummary>({ type: 'loadBytes', bytes: snap.bytes });
        this.currentBytes = new Uint8Array(snap.bytes);
        this.summary.set(summary);
        await this.refreshActivePageAndThumbnails();
      });
    }
  }

  private remapStagedPages(newOrder: number[]): void {
    const oldToNew = new Map<number, number>();
    newOrder.forEach((oldIdx, newIdx) => oldToNew.set(oldIdx, newIdx));
    this.redactions.update((list) =>
      list
        .filter((r) => oldToNew.has(r.pageIndex))
        .map((r) => ({ ...r, pageIndex: oldToNew.get(r.pageIndex)! }))
    );
    this.textEdits.update((list) =>
      list
        .filter((e) => oldToNew.has(e.pageIndex))
        .map((e) => ({ ...e, pageIndex: oldToNew.get(e.pageIndex)! }))
    );
  }

  private resetSessionState(filename: string, bytes: Uint8Array, summary: DocumentSummary): void {
    this.clearImageUrls();
    this.filename.set(filename);
    this.currentBytes = bytes;
    this.summary.set(summary);
    this.activePageIndex.set(0);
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

  private async refreshActivePageAndThumbnails(): Promise<void> {
    await this.renderActivePage();
    await this.renderAllThumbnails();
  }

  async renderActivePage(): Promise<void> {
    if (!this.hasDocument()) return;
    const pageIndex = this.activePageIndex();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = this.zoom() * dpr;
    const gen = ++this.renderGeneration;

    const [rendered, structure] = await Promise.all([
      this.callWorker<{ png: Uint8Array; width: number; height: number }>({
        type: 'renderPage',
        pageIndex,
        scale
      }),
      this.callWorker<PageStructure>({
        type: 'getPageStructure',
        pageIndex
      })
    ]);

    if (gen !== this.renderGeneration) return;
    const prev = this.activePageImageUrl();
    const blobUrl = URL.createObjectURL(new Blob([new Uint8Array(rendered.png)], { type: 'image/png' }));
    this.activePageImageUrl.set(blobUrl);
    this.activePageRenderSize.set({ width: rendered.width, height: rendered.height });
    this.activePageStructure.set(structure);
    if (prev) URL.revokeObjectURL(prev);
  }

  private async renderAllThumbnails(): Promise<void> {
    const count = this.summary()?.pageCount ?? 0;
    const prevMap = this.thumbnails();
    const nextMap: Record<number, string> = {};

    for (let i = 0; i < count; i++) {
      const rendered = await this.callWorker<{ png: Uint8Array; width: number; height: number }>({
        type: 'renderPage',
        pageIndex: i,
        scale: 0.3
      });
      nextMap[i] = URL.createObjectURL(new Blob([new Uint8Array(rendered.png)], { type: 'image/png' }));
    }

    this.thumbnails.set(nextMap);
    Object.values(prevMap).forEach((url) => URL.revokeObjectURL(url));
  }

  private clearImageUrls(): void {
    const prev = this.activePageImageUrl();
    if (prev) URL.revokeObjectURL(prev);
    this.activePageImageUrl.set(null);
    Object.values(this.thumbnails()).forEach((url) => URL.revokeObjectURL(url));
    this.thumbnails.set({});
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

  private async withBusy<T>(label: string, fn: () => Promise<T>): Promise<T> {
    this.busy.set(true);
    this.busyLabel.set(label);
    try {
      return await fn();
    } catch (err) {
      this.toast.show(err instanceof Error ? err.message : String(err), 'danger');
      throw err;
    } finally {
      this.busy.set(false);
      this.busyLabel.set('');
    }
  }
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
