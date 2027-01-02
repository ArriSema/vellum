import { Injectable, WritableSignal, computed, effect, inject, signal, untracked } from '@angular/core';
import { ToastService } from '../ui/toast.service';
import {
  DEFAULT_SANITIZE_OPTIONS,
  DocumentSummary,
  FormField,
  LINE_COLORS,
  MARKUP_COLORS,
  MarkupKind,
  NewFieldKind,
  PageNote,
  PageInfo,
  PagePlace,
  PageTurn,
  PdfFontFamily,
  PdfMetadata,
  PdfRect,
  RedactionMark,
  RedactionMode,
  SanitizeOptions,
  PictureFormat,
  PictureIn,
  ScanLine,
  SearchMatch,
  SignatureItem,
  SourceFile,
  TextSpan,
  TextDraft,
  TextEditItem,
  ToolMode,
  VerificationReport
} from './pdf-models';
import { FileHandle } from './file-access';
import { inOrder, kindOf, sourceOf } from './source-files';
import type { FieldChange } from './form-build';
import type { OutlineEdit } from './page-crop';
import { moveTogether } from './page-order';
import { Part } from './split';
import { Packed, download, zipOf } from './zip';
import { TextReader, startReader } from '../reader/ocr';
import { PageArrangement, firstOfRow, rowOf } from '../reader/page-layout';
import { rotateRect } from './rotate-rect';

interface HistorySnapshot {
  bytes: Uint8Array;
  redactions: RedactionMark[];
  textEdits: TextEditItem[];
  signatures: SignatureItem[];
  activePageIndex: number;
  redacted: boolean;
}

/** Work that has not been saved, with all that is needed to carry on with it. */
export interface Draft extends HistorySnapshot {
  filename: string;
  handle: FileHandle | null;
  lastModified: number;
}

/** A file that is open, as its tab shows it. */
export interface OpenFile {
  id: string;
  name: string;
  unsaved: boolean;
}

/** All there is to an open file while another is being looked at. The engine holds only the one in front. */
interface Parked extends HistorySnapshot {
  id: string;
  filename: string;
  kept: Uint8Array | null;
  handle: FileHandle | null;
  lastModified: number;
  redactionSaved: boolean;
  unlocked: boolean;
  made: boolean;
  picturesDismissed: boolean;
  turnedDismissed: boolean;
  verification: VerificationReport | null;
  undo: HistorySnapshot[];
  redo: HistorySnapshot[];
  place: PagePlace;
  zoom: number;
  fit: 'auto' | 'width' | 'page' | null;
  unsaved: boolean;
  draft: Draft | null;
}

/** Why saving over the file needs a yes first. */
export type OverwriteReason = 'redacted' | 'unlocked' | 'changed';

export type ExportKind = 'smaller' | 'pictures' | 'images' | 'split' | 'protect';

type EngineResult = { summary: DocumentSummary; bytes: Uint8Array };

type StagedKind = 'mark' | 'text' | 'signature';

/** A comment being written. One not yet in the file has no index, and may be on words: where they are, for each line. */
export type NoteDraft = Omit<PageNote, 'index'> & { index?: number; saved: string; spans?: TextSpan[]; on?: SearchMatch[] };

type MarkupTool = 'highlight' | 'underline' | 'strikeout' | 'comment';

/** What a draft says and how, to compare. */
const gist = (d: Omit<TextDraft, 'caret'>) => JSON.stringify([d.text.trimEnd(), d.font, d.fontSize, d.colorHex, !!d.original]);

const MARKUP_KINDS: Partial<Record<ToolMode, MarkupKind>> = { highlight: 'Highlight', underline: 'Underline', strikeout: 'StrikeOut' };

const VIEW_KEY = 'vellum.view';

function readView(): PageArrangement {
  try {
    const kept = localStorage.getItem(VIEW_KEY);
    return kept === 'pairs' || kept === 'book' ? kept : 'column';
  } catch {
    return 'column';
  }
}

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
  /** Whether it was made here, of pictures or several files, and so is not an edited copy of anything. */
  private readonly made = signal(false);
  private searchRun = 0;
  /** Fields being written to the file, and the change under way: see fillField. */
  private filling: Promise<void> = Promise.resolve();
  private changing: Promise<unknown> = Promise.resolve();
  private nudgedAt = 0;
  private letterTimer = 0;
  private picturesRun = 0;
  private stopping = false;
  /** When the file being worked on was last changed, as far as this window knows. */
  private lastModified = 0;
  /** Whether the file saved to already lacks what has been redacted. */
  private redactionSaved = false;
  private answerOverwrite: ((yes: boolean) => void) | null = null;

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
  /** How the pages are laid out, kept for the next time. */
  readonly view = signal<PageArrangement>(readView());
  /** Zooms about the middle of the window, while there is a page to zoom. */
  zoomer: ((factor: number) => void) | null = null;
  /** Whether only the page is shown, over the whole screen. */
  readonly fullScreen = signal(false);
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

  // Staged signatures, and the one in hand. It is kept only until this window is closed.
  readonly signatures = signal<SignatureItem[]>([]);
  readonly selectedSignatureId = signal<string | null>(null);
  readonly signature = signal<{ image: Uint8Array; url: string; ratio: number } | null>(null);
  readonly signing = signal(false);

  // Mark-up and form fields, which are written to the file at once
  private readonly markupColors = signal<Record<MarkupTool, string>>({
    highlight: MARKUP_COLORS[0].hex,
    underline: LINE_COLORS[0].hex,
    strikeout: LINE_COLORS[0].hex,
    comment: MARKUP_COLORS[0].hex
  });
  /** The colour of the tool in hand: each keeps its own. */
  readonly markupColor = computed<string>(() => this.markupColors()[this.activeTool() as MarkupTool] ?? MARKUP_COLORS[0].hex);
  readonly textSelection = signal<TextSpan[]>([]);
  readonly noteDraft = signal<NoteDraft | null>(null);
  /** Something typed in a field that has not reached the file yet. */
  readonly typing = signal(false);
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
  readonly locked = signal<{ file: File; handle: FileHandle | null; wrong: boolean } | null>(null);
  /** The file itself, where the browser lets it be saved to. */
  readonly handle = signal<FileHandle | null>(null);
  /** Whether it was opened with a password, which a saved copy no longer has. */
  private readonly unlocked = signal(false);
  /** The files open, in the order of their tabs, and the one in front: none, while the start page is. */
  private readonly order = signal<string[]>([]);
  readonly activeId = signal<string | null>(null);
  private readonly parked = signal<ReadonlyMap<string, Parked>>(new Map());
  readonly openFileTabs = computed<OpenFile[]>(() =>
    this.order().map((id) => {
      const away = this.parked().get(id);
      return away ? { id, name: away.filename, unsaved: away.unsaved } : { id, name: this.filename() ?? '', unsaved: this.unsaved() };
    })
  );
  readonly anyUnsaved = computed(() => this.openFileTabs().some((f) => f.unsaved));
  /** What to keep of every open file in case the window closes. */
  readonly drafts = computed<ReadonlyMap<string, Draft>>(() => {
    const all = new Map<string, Draft>();
    for (const id of this.order()) {
      const draft = id === this.activeId() ? this.draft() : this.parked().get(id)?.draft;
      if (draft) all.set(id, draft);
    }
    return all;
  });
  /** What part of the page in front is at the top of the window. */
  reading: PagePlace = { pageIndex: 0, y: 0 };
  private unlocking: (() => void) | null = null;
  /** Asked before saving over the file. */
  readonly overwriting = signal<OverwriteReason[] | null>(null);

  /** The pages that are pictures of text, which cannot be searched until they are read. */
  readonly pictures = signal<number[]>([]);
  /** Whether the offer to read them has been put away, for this document. */
  readonly picturesDismissed = signal(false);
  readonly recognising = signal(false);
  /** Whether what is under way can be stopped between two pages. */
  readonly stoppable = signal(false);
  /** The other ways to export, while they are open, and the pages chosen for them. */
  readonly exporting = signal<{ kind: ExportKind; pages: number[]; lock?: boolean } | null>(null);
  /** What kind of field is put on a page next, and the one being set up. */
  readonly fieldKind = signal<NewFieldKind>('text');
  readonly fieldHeld = signal<{ pageIndex: number; index: number } | null>(null);
  readonly fieldInHand = computed<FormField | null>(() => {
    const held = this.fieldHeld();
    return this.fields().find((f) => f.pageIndex === held?.pageIndex && f.index === held.index) ?? null;
  });
  /** The box drawn on a page to crop to. */
  readonly cropBox = signal<{ pageIndex: number; rect: PdfRect } | null>(null);
  /** The pages whose words lie sideways or upside down, and whether the offer to turn them has been put away. */
  readonly turned = signal<PageTurn[]>([]);
  readonly turnedDismissed = signal(false);

  /** The window that converts several files at once. It has nothing to do with the file in front. */
  readonly batching = signal(false);

  // History
  private readonly undoStack = signal<HistorySnapshot[]>([]);
  private readonly redoStack = signal<HistorySnapshot[]>([]);

  readonly hasDocument = computed(() => this.summary() !== null);
  readonly pages = computed<PageInfo[]>(() => this.summary()?.pages ?? []);
  readonly activePage = computed<PageInfo | null>(() => this.pages()[this.activePageIndex()] ?? null);
  readonly metadata = computed<PdfMetadata | null>(() => this.summary()?.metadata ?? null);
  readonly canUndo = computed(() => this.undoStack().length > 0);
  readonly canRedo = computed(() => this.redoStack().length > 0);
  /** Whether words being typed would add to what is staged. */
  private readonly drafting = computed(() => {
    const d = this.textDraft();
    return !!d && !d.editingId && (d.kind === 'add' ? d.text.trim() !== '' : gist(d) !== d.was);
  });
  private readonly commenting = computed(() => {
    const note = this.noteDraft();
    return !!note && note.contents.trim() !== note.saved.trim();
  });
  readonly pendingCount = computed(
    () => this.redactions().length + this.textEdits().length + this.signatures().length + (this.drafting() ? 1 : 0)
  );
  /** Work that closing the document would lose. */
  readonly unsaved = computed(() => this.pendingCount() > 0 || this.typing() || this.commenting() || this.currentBytes() !== this.keptBytes());

  /** What to keep in case the window closes. Not for an unlocked PDF: a copy would be one without its password. */
  readonly draft = computed<Draft | null>(() => {
    const snap = this.snapshot();
    if (!snap || !this.unsaved() || this.unlocked()) return null;
    return { ...snap, filename: this.filename() ?? 'document.pdf', handle: this.handle(), lastModified: this.lastModified };
  });

  readonly outline = computed(() => this.summary()?.outline ?? []);
  readonly notes = computed(() => this.summary()?.notes ?? []);
  readonly fields = computed(() => this.summary()?.fields ?? []);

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
    effect(() => {
      this.layoutVersion();
      untracked(() => void this.surveyPages());
    });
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

  /** Opens files that can later be saved to. One that is open already is brought to the front. */
  async openHandles(handles: FileHandle[]): Promise<void> {
    const files: [File, FileHandle][] = [];
    let shown: string | null = null;
    for (const handle of handles) {
      try {
        const open = await this.holding(handle);
        if (open) shown = open;
        else files.push([await handle.getFile(), handle]);
      } catch {
        this.toast.show(`${handle.name} could not be opened.`, 'danger');
      }
    }
    if (files.length > 0) await this.openFiles(files.map(([file]) => file), new Map(files));
    else if (shown) await this.showFile(shown);
  }

  /** Which open file this is, if it is one. */
  private async holding(handle: FileHandle): Promise<string | null> {
    for (const id of this.order()) {
      const other = id === this.activeId() ? this.handle() : this.parked().get(id)?.handle;
      if (await other?.isSameEntry(handle)) return id;
    }
    return null;
  }

  /** Opens PDFs, each in a tab of its own, and makes one of any pictures among them. */
  async openFiles(files: File[], handles: ReadonlyMap<File, FileHandle> = new Map()): Promise<void> {
    const pictures: File[] = [];
    for (const file of inOrder(files)) {
      if (kindOf(new Uint8Array(await file.slice(0, 1024).arrayBuffer())) !== 'pdf') pictures.push(file);
      else {
        await this.openFile(file, undefined, handles.get(file) ?? null);
        // One at a time is asked for its password.
        if (this.locked()) await new Promise<void>((done) => (this.unlocking = done));
        await this.changing;
      }
    }
    if (pictures.length > 0) await this.joinFiles(pictures);
  }

  /** The password has been given, or will not be. */
  dropLocked(): void {
    this.locked.set(null);
    this.unlocking?.();
    this.unlocking = null;
  }

  /** Makes one PDF of several files, or of a picture. */
  async joinFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    await this.settle();
    await this.attempt(files.length === 1 ? `Opening ${files[0].name}…` : `Putting ${files.length} files together…`, async () => {
      const sources = await this.sourcesOf(files);
      const res = await this.callWorker<EngineResult>({ type: 'combineFiles', files: sources });
      const base = sources[0].name.replace(/\.[^.]+$/, '');
      this.resetSessionState(files.length === 1 ? `${base}.pdf` : `${base}-and-others.pdf`, res.bytes, res.summary);
      // There is no such file yet.
      this.keptBytes.set(null);
      this.made.set(true);
      if (files.length > 1) {
        this.toast.show(`Put ${files.length} files together, in the order of their names. Drag the pages in Pages to change it.`, 'success', 6000);
      }
    });
  }

  async openFile(file: File, password?: string, handle: FileHandle | null = null): Promise<void> {
    await this.settle();
    await this.attempt('Opening PDF…', async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      try {
        const res = await this.callWorker<EngineResult>({ type: 'loadBytes', bytes, password });
        this.resetSessionState(file.name, res.bytes, res.summary);
        this.handle.set(handle);
        this.lastModified = file.lastModified;
        this.unlocked.set(password !== undefined);
        this.dropLocked();
      } catch (err) {
        if ((err as { code?: string }).code !== 'password') throw err;
        this.locked.set({ file, handle, wrong: password !== undefined });
        return;
      }
      if (password !== undefined) {
        this.toast.show('Unlocked. A copy you export will open without the password.', 'info', 6000);
      }
    });
  }

  /** Carries on with work that was kept when its window closed. Returns whether it could be opened. */
  async resume(draft: Draft): Promise<boolean> {
    await this.settle();
    return this.attempt('Opening your work…', async () => {
      const { summary } = await this.callWorker<EngineResult>({ type: 'loadBytes', bytes: draft.bytes });
      this.resetSessionState(draft.filename, draft.bytes, summary);
      // Nothing on disk holds this yet.
      this.keptBytes.set(null);
      this.handle.set(draft.handle);
      this.lastModified = draft.lastModified;
      this.restore(draft);
      this.selectPage(draft.activePageIndex);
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

  // --- Several files open ---

  /** Brings another open file to the front. */
  async showFile(id: string): Promise<boolean> {
    if (id === this.activeId()) return true;
    await this.settle();
    const next = this.parked().get(id);
    if (!next) return false;
    return this.attempt(`Showing ${next.filename}…`, async () => {
      const { summary } = await this.callWorker<EngineResult>({ type: 'loadBytes', bytes: next.bytes });
      const tool = this.activeTool();
      this.resetSessionState(next.filename, next.bytes, summary, id);
      this.keptBytes.set(next.kept);
      this.handle.set(next.handle);
      this.lastModified = next.lastModified;
      this.redactionSaved = next.redactionSaved;
      this.unlocked.set(next.unlocked);
      this.made.set(next.made);
      this.picturesDismissed.set(next.picturesDismissed);
      this.turnedDismissed.set(next.turnedDismissed);
      this.restore(next);
      this.lastVerification.set(next.verification);
      this.undoStack.set(next.undo);
      this.redoStack.set(next.redo);
      this.fit.set(next.fit);
      this.zoom.set(next.zoom);
      this.destination.set({ ...next.place });
      // What was in hand stays in hand, unless it was a panel about the other file.
      if (!['pages', 'search', 'metadata'].includes(tool)) this.activeTool.set(tool);
    });
  }

  /** Goes to the start page, with every file left open. */
  async goHome(): Promise<void> {
    if (!this.hasDocument() || this.busy()) return;
    await this.settle();
    if (this.busy()) return;
    this.park();
    this.clearDocument();
  }

  /** Puts the file in front away as it stands. */
  private park(): void {
    const id = this.activeId();
    const snap = this.snapshot();
    if (!id || !snap) return;
    const away: Parked = {
      ...snap,
      id,
      filename: this.filename() ?? 'document.pdf',
      kept: this.keptBytes(),
      handle: this.handle(),
      lastModified: this.lastModified,
      redactionSaved: this.redactionSaved,
      unlocked: this.unlocked(),
      made: this.made(),
      picturesDismissed: this.picturesDismissed(),
      turnedDismissed: this.turnedDismissed(),
      verification: this.lastVerification(),
      undo: this.undoStack(),
      redo: this.redoStack(),
      place: this.reading,
      zoom: this.zoom(),
      fit: this.fit(),
      unsaved: this.unsaved(),
      draft: this.draft()
    };
    this.parked.update((all) => new Map(all).set(id, away));
    this.activeId.set(null);
  }

  /** Closes a file, and shows the one beside it if it was in front. */
  async closeFile(id: string): Promise<void> {
    if (this.busy()) return;
    if (id === this.activeId()) {
      await this.settle();
      if (this.busy() || id !== this.activeId()) return;
      const order = this.order();
      const at = order.indexOf(id);
      const beside = order[at + 1] ?? order[at - 1];
      if (!beside) this.clearDocument();
      // If the other cannot be shown, this one stays.
      else if (!(await this.showFile(beside))) return;
    }
    this.parked.update((all) => {
      const left = new Map(all);
      left.delete(id);
      return left;
    });
    this.order.update((list) => list.filter((x) => x !== id));
    if (this.activeId() === id) this.activeId.set(null);
  }

  private clearDocument(): void {
    this.clearDrafts();
    this.searchRun++;
    this.findOpen.set(false);
    this.version.update((v) => v + 1);
    this.layoutVersion.update((v) => v + 1);
    this.currentBytes.set(null);
    this.keptBytes.set(null);
    this.handle.set(null);
    this.unlocked.set(false);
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
    this.activeTool.set('select');
  }

  setTool(tool: ToolMode): void {
    this.finishText();
    void this.finishNote();
    // Search shows the same matches in its own panel.
    if (tool === 'search') this.findOpen.set(false);
    else if (tool === 'pages' && this.findOpen()) this.closeFind();
    this.cropBox.set(null);
    this.fieldHeld.set(null);
    this.activeTool.set(tool);
  }

  private clearDrafts(): void {
    this.signatures.set([]);
    this.select(null);
    this.noteDraft.set(null);
    this.cropBox.set(null);
    this.fieldHeld.set(null);
    this.textSelection.set([]);
    this.typing.set(false);
  }

  /** Goes to a page, or a place on it (in points from its top). */
  selectPage(index: number, y = 0, reveal?: PdfRect): void {
    const count = this.summary()?.pageCount ?? 0;
    if (index < 0 || index >= count) return;
    this.activePageIndex.set(index);
    this.destination.set({ pageIndex: index, y, reveal });
  }

  /** Goes to the next or previous page, or pair of pages. */
  stepPage(by: 1 | -1): void {
    const view = this.view();
    this.selectPage(Math.min(this.pages().length - 1, firstOfRow(rowOf(this.activePageIndex(), view) + by, view)));
  }

  /** Whether there is another page, or pair, that way. */
  canStep(by: 1 | -1): boolean {
    const view = this.view();
    const row = rowOf(this.activePageIndex(), view) + by;
    return row >= 0 && firstOfRow(row, view) < this.pages().length;
  }

  setView(view: PageArrangement): void {
    this.view.set(view);
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* For this window only. */
    }
  }

  setFit(fit: 'auto' | 'width' | 'page'): void {
    this.fit.set(fit);
    // A whole page is worth seeing from its top.
    if (fit === 'page') this.selectPage(this.activePageIndex());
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

  /** Opens words for typing where they stand, once any being typed are put away. */
  startText(draft: Omit<TextDraft, 'was'>): void {
    this.finishText();
    // Or the Delete key would still be for the last one.
    this.select(null);
    this.textDraft.set({ ...draft, was: gist(draft) });
    this.checkLetters();
  }

  changeText(change: Partial<Pick<TextDraft, 'text' | 'font' | 'fontSize' | 'colorHex' | 'original'>>): void {
    this.textDraft.update((d) => (d ? { ...d, ...change } : null));
    this.checkLetters();
  }

  /** Stages the words being typed. A line left as it was is left alone, and one left empty is taken out. */
  finishText(): void {
    const draft = this.textDraft();
    if (!draft) return;
    this.textDraft.set(null);
    if (gist(draft) === draft.was) return;
    const { editingId, was, caret, ...edit } = draft;
    const item = { ...edit, text: edit.text.trimEnd() };
    const empty = !item.text.trim();
    if (empty && item.kind === 'add') {
      if (editingId) this.removeTextEdit(editingId);
    } else if (editingId) {
      this.updateTextEdit(editingId, item);
    } else {
      this.addTextEdit(item);
    }
  }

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

  /** Sees whether the document's own font has the letters of the words being written, once the typing pauses. */
  checkLetters(): void {
    window.clearTimeout(this.letterTimer);
    this.letterTimer = window.setTimeout(async () => {
      const draft = this.textDraft();
      if (!draft?.original || !draft.originalRect) return;
      const { pageIndex, originalRect: area, text } = draft;
      const missing = await this.callWorker<string>({ type: 'missingLetters', pageIndex, area, text }).catch(() => '');
      this.textDraft.update((d) => (d && d.text === text && d.originalRect === area ? { ...d, missing } : d));
    }, 150);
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

  stageMatchesForRedaction(matches: SearchMatch[], mode: RedactionMode, source: RedactionMark['source'] = 'search'): void {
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
      source,
      matchedText: m.text,
      textRects: m.textRects
    }));
    this.redactions.update((list) => [...list, ...newMarks]);
    this.lastVerification.set(null);
    // Selecting words shows its own result.
    if (source === 'manual') return;
    this.toast.show(
      `Staged ${newMarks.length} ${newMarks.length === 1 ? 'mark' : 'marks'}. Nothing is removed until you apply.`,
      'success'
    );
  }

  // --- Permanent Burn-In (True Redaction + Baked Text Edits) ---

  /** Applies everything staged. Returns what the check found, or null if nothing was applied. */
  async applyPendingChanges(): Promise<VerificationReport | null> {
    if (!this.hasDocument()) return null;
    this.finishText();
    const redactions = this.redactions();
    const textEdits = this.textEdits();
    const signatures = this.signatures();
    if (this.pendingCount() === 0) {
      this.toast.show('Nothing is staged to apply.', 'info');
      return null;
    }

    let report: VerificationReport | null = null;
    await this.change('Applying changes…', async () => {
      const res = await this.callWorker<EngineResult & { verification: VerificationReport }>({
        type: 'applyEdits',
        redactions,
        textEdits,
        signatures,
        // Only a redaction is a reason to: adding a line of text should not cost a document its bookmarks and comments.
        sanitize: redactions.length > 0 && this.scrubOnApply() ? this.sanitizeOptions() : undefined
      });
      this.accept(res);
      if (redactions.length > 0) {
        this.redacted.set(true);
        this.redactionSaved = false;
      }
      // Only those sent: one drawn while this ran is still waiting.
      this.redactions.update((list) => list.filter((r) => !redactions.includes(r)));
      this.textEdits.update((list) => list.filter((e) => !textEdits.includes(e)));
      this.signatures.update((list) => list.filter((x) => !signatures.includes(x)));
      this.select(null);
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
    this.finishText();
    await this.turnPages([{ pageIndex, by: deltaDegrees }]);
  }

  /** Turns the pages found lying sideways or upside down, so that they read across. */
  async turnUpright(): Promise<void> {
    this.finishText();
    await this.turnPages(this.turned());
  }

  private async turnPages(turns: PageTurn[]): Promise<void> {
    if (turns.some((t) => this.holdsPlaced(t.pageIndex))) {
      this.toast.show('Apply or remove the text and signatures staged on the page before turning it.', 'info');
      return;
    }
    const before = this.pages();
    if (turns.length === 0 || turns.some((t) => !before[t.pageIndex])) return;
    await this.change(turns.length === 1 ? 'Turning page…' : 'Turning pages…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'turnPages', turns }), true);
      this.turnMarks(turns, before);
    });
  }

  /** Whether text or a signature is staged on a page, which could not turn with it. */
  private holdsPlaced(pageIndex: number): boolean {
    return [...this.textEdits(), ...this.signatures()].some((e) => e.pageIndex === pageIndex);
  }

  /** Staged marks turn with their page, to stay on what they were drawn over. */
  private turnMarks(turns: PageTurn[], before: PageInfo[]): void {
    this.redactions.update((list) =>
      list.map((mark) => {
        const by = turns.find((t) => t.pageIndex === mark.pageIndex)?.by;
        if (!by) return mark;
        const { width, height } = before[mark.pageIndex];
        const turn = (r: PdfRect) => rotateRect(r, by, width, height);
        return { ...mark, rect: turn(mark.rect), textRects: mark.textRects?.map(turn) };
      })
    );
  }

  async movePage(fromIndex: number, toIndex: number): Promise<void> {
    if (toIndex < 0 || toIndex >= this.pages().length) return;
    await this.reorderPages(moveTogether(this.pages().length, fromIndex, toIndex, new Set()));
  }

  async reorderPages(order: number[]): Promise<void> {
    if (order.every((page, i) => page === i)) return;
    await this.change('Moving pages…', async () => {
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
      this.signatures.update(copy);
      this.selectPage(pageIndex + 1);
      this.toast.show(`Duplicated page ${pageIndex + 1}.`, 'success');
    });
  }

  async deletePages(pages: number[]): Promise<void> {
    if (pages.length >= this.pages().length) {
      this.toast.show('A PDF must keep at least one page.', 'danger');
      return;
    }
    const going = new Set(pages);
    const newIndex = (page: number) => (going.has(page) ? -1 : page - pages.filter((p) => p < page).length);
    await this.change(pages.length === 1 ? 'Deleting page…' : 'Deleting pages…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'deletePages', pageIndices: pages }), true);
      this.remapStagedPages(newIndex);
      const page = this.activePageIndex();
      this.selectPage(Math.max(0, Math.min(page - pages.filter((p) => p < page).length, this.pages().length - 1)));
      this.toast.show(pages.length === 1 ? `Deleted page ${pages[0] + 1}.` : `Deleted ${pages.length} pages.`, 'info');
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

  /** Adds PDFs and pictures at the end, in the order of their names. */
  async addFiles(files: File[]): Promise<void> {
    if (files.length === 0) return;
    await this.change(files.length === 1 ? `Adding ${files[0].name}…` : `Adding ${files.length} files…`, async () => {
      const first = this.pages().length;
      const res = await this.callWorker<EngineResult & { addedPages: number }>({ type: 'addFiles', files: await this.sourcesOf(files) });
      this.accept(res, true);
      this.selectPage(first);
      const from = files.length === 1 ? files[0].name : `${files.length} files, in the order of their names`;
      this.toast.show(`Added ${res.addedPages} ${res.addedPages === 1 ? 'page' : 'pages'} from ${from}.`, 'success', 5000);
    });
  }

  private async sourcesOf(files: File[]): Promise<SourceFile[]> {
    const sources: SourceFile[] = [];
    for (const file of inOrder(files)) {
      sources.push(
        await sourceOf(file, (bytes) => {
          this.busyLabel.set(`Reading ${file.name}…`);
          return this.callWorker<Uint8Array>({ type: 'heicToJpeg', bytes });
        })
      );
    }
    return sources;
  }

  async extractPages(pages: number[]): Promise<void> {
    await this.settle();
    if (this.stagedOn(pages)) {
      this.toast.show('Changes are staged on these pages. Apply them first, or the copy would still hold the original content.', 'danger', 6000);
      return;
    }
    const one = pages.length === 1;
    await this.attempt(one ? `Extracting page ${pages[0] + 1}…` : 'Extracting pages…', async () => {
      const pageIndices = [...pages].sort((a, b) => a - b);
      const bytes = await this.callWorker<Uint8Array>({ type: 'extractPages', pageIndices });
      const base = this.baseName();
      download(new Uint8Array(bytes), `${base}-${one ? `page-${pages[0] + 1}` : `${pages.length}-pages`}.pdf`);
      this.toast.show(one ? `Downloaded page ${pages[0] + 1}.` : `Downloaded ${pages.length} pages as one PDF.`, 'success');
    });
  }

  // --- Cropping ---

  /** The pages of the same size as one, which the same box fits. */
  pagesLike(pageIndex: number): number[] {
    const like = this.pages()[pageIndex];
    return this.pages().filter((p) => Math.abs(p.width - like.width) < 1 && Math.abs(p.height - like.height) < 1).map((p) => p.index);
  }

  /** Cuts pages to the box drawn, and hides what is outside or takes it out of the file. */
  async crop(pages: number[], remove: boolean): Promise<void> {
    const box = this.cropBox();
    if (!box) return;
    await this.settle();
    if (this.stagedOn(pages)) {
      this.toast.show('Changes are staged on these pages. Apply or remove them before cropping.', 'danger', 6000);
      return;
    }
    await this.change(pages.length === 1 ? 'Cropping page…' : 'Cropping pages…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'cropPages', pageIndices: pages, box: box.rect, remove }), true);
      if (remove) this.redacted.set(true);
      this.selectPage(box.pageIndex);
      const which = pages.length === 1 ? `page ${pages[0] + 1}` : `${pages.length} pages`;
      this.toast.show(
        remove ? `Cropped ${which}. What was outside is gone from the file.` : `Cropped ${which}. What is outside is hidden, but still in the file.`,
        'success',
        6000
      );
    });
  }

  async uncrop(pageIndex: number): Promise<void> {
    await this.settle();
    if (this.stagedOn([pageIndex])) {
      this.toast.show('Changes are staged on this page. Apply or remove them first.', 'danger', 6000);
      return;
    }
    await this.change('Showing the whole page…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'uncropPages', pageIndices: [pageIndex] }), true);
      this.selectPage(pageIndex);
    });
  }

  private stagedOn(pages: number[]): boolean {
    return [...this.redactions(), ...this.textEdits(), ...this.signatures()].some((x) => pages.includes(x.pageIndex));
  }

  // --- Bookmarks ---

  async editBookmarks(edit: OutlineEdit): Promise<void> {
    await this.change(edit.kind === 'delete' ? 'Deleting bookmark…' : 'Saving bookmark…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'editOutline', edit }));
    });
  }

  // --- Filling in forms ---

  /**
   * Writes a field to the file. This does not hold up the reader, who is on to the next field by now: fields wait for
   * one another and for any change under way, and any later change, export or printout waits for them.
   */
  fillField(field: FormField, value: string | boolean): Promise<void> {
    const { pageIndex, index, name } = field;
    return this.inTurn({ type: 'fillField', pageIndex, index, name, value });
  }

  /** Puts a new field on a page, and takes it in hand. */
  addField(pageIndex: number, rect: PdfRect): Promise<void> {
    return this.inTurn({ type: 'addField', pageIndex, kind: this.fieldKind(), rect }, () => {
      const last = this.fields().filter((f) => f.pageIndex === pageIndex).at(-1);
      if (last) this.fieldHeld.set({ pageIndex, index: last.index });
    });
  }

  changeField({ pageIndex, index, name }: FormField, change: FieldChange): Promise<void> {
    return this.inTurn({ type: 'changeField', pageIndex, index, name, change });
  }

  deleteField({ pageIndex, index, name }: FormField): Promise<void> {
    this.fieldHeld.set(null);
    return this.inTurn({ type: 'deleteField', pageIndex, index, name });
  }

  private inTurn(command: { type: string } & Record<string, unknown>, then?: () => void): Promise<void> {
    const before = Promise.all([this.filling, this.changing]);
    this.filling = before.then(async () => {
      if (!this.hasDocument()) return;
      const undo = this.undoStack();
      const redo = this.redoStack();
      this.pushUndo();
      try {
        this.accept(await this.callWorker<EngineResult>(command));
        then?.();
      } catch (err) {
        this.undoStack.set(undo);
        this.redoStack.set(redo);
        this.toast.show((err as Error).message, 'danger', 6000);
      }
    });
    return this.filling;
  }

  /** Waits for what has been typed, in the page or a field, to be taken in. */
  private async settle(): Promise<void> {
    this.finishText();
    await this.finishNote();
    let seen: Promise<void>;
    do {
      seen = this.filling;
      await seen;
    } while (seen !== this.filling);
  }

  // --- Mark-up ---

  setMarkupColor(colorHex: string): void {
    this.markupColors.update((colors) => ({ ...colors, [this.activeTool()]: colorHex }));
    // A comment not written yet takes it too.
    this.noteDraft.update((note) => (note && note.index === undefined ? { ...note, colorHex } : note));
  }

  /** Does to the words selected what the tool in hand is for: marks them up, opens a comment on them or redacts them. */
  async useSelection(): Promise<void> {
    const spans = this.textSelection();
    const tool = this.activeTool();
    const kind = MARKUP_KINDS[tool];
    const redacting = tool === 'blackout' || tool === 'erase';
    if ((!kind && !redacting && tool !== 'comment') || spans.length === 0 || this.busy()) return;
    this.textSelection.set([]);
    document.getSelection()?.removeAllRanges();
    if (!kind) {
      await this.finishNote();
      const version = this.version();
      const on = await this.callWorker<SearchMatch[]>({ type: 'locateSpans', spans }).catch(() => []);
      if (on.length === 0 || version !== this.version() || tool !== this.activeTool()) return;
      if (redacting) {
        this.stageMatchesForRedaction(on, tool, 'manual');
        return;
      }
      const { pageIndex, rect } = on.filter((m) => m.pageIndex === on[0].pageIndex).at(-1)!;
      this.noteDraft.set({ pageIndex, type: 'Highlight', rect, areas: [], contents: '', saved: '', colorHex: this.markupColor(), spans, on });
      return;
    }
    await this.change('Marking up…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'addMarkup', kind, spans, colorHex: this.markupColor() }));
    });
  }

  async saveNote(note: NoteDraft): Promise<void> {
    this.noteDraft.set(null);
    const { pageIndex, contents, colorHex, spans } = note;
    if (note.index === undefined && !contents.trim()) return;
    await this.change('Saving comment…', async () => {
      this.accept(
        await this.callWorker<EngineResult>(
          spans
            ? { type: 'addMarkup', kind: 'Highlight', spans, colorHex, contents }
            : note.index === undefined
              ? { type: 'addComment', pageIndex, at: [note.rect[0], note.rect[1]], contents, colorHex }
              : { type: 'changeNote', note: { pageIndex, index: note.index, type: note.type }, change: { contents, colorHex } }
        )
      );
    });
  }

  async deleteNote(note: Pick<PageNote, 'pageIndex' | 'index' | 'type'>): Promise<void> {
    this.noteDraft.set(null);
    const { pageIndex, index, type } = note;
    await this.change('Deleting…', async () => {
      this.accept(await this.callWorker<EngineResult>({ type: 'changeNote', note: { pageIndex, index, type }, change: null }));
    });
  }

  async openNote(note: PageNote): Promise<void> {
    await this.finishNote();
    this.noteDraft.set({ ...note, saved: note.contents });
  }

  /** Saves the comment being written, if it says something new, and puts it away. */
  async finishNote(): Promise<void> {
    const note = this.noteDraft();
    if (note && this.commenting()) await this.saveNote(note);
  }

  /** Changes the colour of a comment or of what is marked up: at once, if it is in the file. */
  async recolourNote(colorHex: string): Promise<void> {
    const note = this.noteDraft();
    if (!note || this.busy()) return;
    this.noteDraft.set({ ...note, colorHex, saved: note.index === undefined ? note.saved : note.contents });
    if (note.index === undefined || note.colorHex === colorHex) return;
    const { pageIndex, index, type, contents } = note;
    await this.change('Changing colour…', async () => {
      this.accept(
        await this.callWorker<EngineResult>({ type: 'changeNote', note: { pageIndex, index, type }, change: { contents, colorHex } })
      );
    });
  }

  // --- Signatures ---

  placeSignature(pageIndex: number, at: [number, number]): void {
    const ink = this.signature();
    const page = this.pages()[pageIndex];
    if (!ink || !page) return;
    const width = Math.min(170, page.width * 0.4, page.height * 0.4 * ink.ratio);
    const height = width / ink.ratio;
    const x = Math.max(0, Math.min(page.width - width, at[0] - width / 2));
    const y = Math.max(0, Math.min(page.height - height, at[1] - height / 2));
    this.pushUndo();
    const item: SignatureItem = { id: `sig-${Date.now()}`, pageIndex, rect: [x, y, x + width, y + height], image: ink.image, url: ink.url };
    this.signatures.update((list) => [...list, item]);
    this.select('signature', item.id);
  }

  removeSignature(id: string): void {
    this.pushUndo();
    this.signatures.update((list) => list.filter((x) => x.id !== id));
  }

  // --- Moving what is staged ---

  select(kind: StagedKind | null, id = ''): void {
    this.selectedRedactionId.set(kind === 'mark' ? id : null);
    this.selectedTextEditId.set(kind === 'text' ? id : null);
    this.selectedSignatureId.set(kind === 'signature' ? id : null);
  }

  /** Puts something staged in another place, or at another size. A match found by Search stays on its letters. */
  place(kind: StagedKind, id: string, rect: PdfRect, keepHistory = true): void {
    if (keepHistory) this.pushUndo();
    if (kind === 'mark') {
      this.redactions.update((list) => list.map((x) => (x.id === id && !x.textRects?.length ? { ...x, rect } : x)));
    } else if (kind === 'signature') {
      this.signatures.update((list) => list.map((x) => (x.id === id ? { ...x, rect } : x)));
    } else {
      this.textEdits.update((list) =>
        list.map((x) => {
          if (x.id !== id) return x;
          const [dx, dy] = x.shift ?? [0, 0];
          return { ...x, rect, shift: [dx + rect[0] - x.rect[0], dy + rect[1] - x.rect[1]] as [number, number] };
        })
      );
    }
  }

  /** Moves whatever staged thing is selected by a little. Returns whether there was one. */
  nudge(dx: number, dy: number): boolean {
    const [kind, item] = [
      ['mark', this.redactions().find((x) => x.id === this.selectedRedactionId() && !x.textRects?.length)] as const,
      ['text', this.textEdits().find((x) => x.id === this.selectedTextEditId())] as const,
      ['signature', this.signatures().find((x) => x.id === this.selectedSignatureId())] as const
    ].find(([, x]) => x) ?? [null, null];
    const page = item && this.pages()[item.pageIndex];
    if (!kind || !item || !page) return false;
    const [x0, y0, x1, y1] = item.rect;
    const x = Math.max(-x0, Math.min(page.width - x1, dx));
    const y = Math.max(-y0, Math.min(page.height - y1, dy));
    // A run of key presses is one step to undo.
    const now = Date.now();
    this.place(kind, item.id, [x0 + x, y0 + y, x1 + x, y1 + y], now - this.nudgedAt > 1000);
    this.nudgedAt = now;
    return true;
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

  /** The document with everything staged applied and checked, or null if it should not go out as it is. */
  private async finished(): Promise<Uint8Array | null> {
    if (this.pendingCount() > 0) {
      const report = await this.applyPendingChanges();
      if (!report) return null;
      if (!report.verified) {
        this.toast.show('Not saved: the check found something left. See the panel, then save or export again if you accept it.', 'danger', 8000);
        return null;
      }
    }
    return this.currentBytes();
  }

  /** Saves over the file that was opened, or downloads a copy where the browser cannot. */
  async save(): Promise<void> {
    const handle = this.handle();
    if (!handle) return this.exportPdf();
    if (!this.hasDocument() || this.busy()) return;
    // The browser may ask something first, and another file could be brought to the front meanwhile.
    const id = this.activeId();
    const moved = () => id !== this.activeId();
    try {
      // First, while the browser still sees this as the answer to a click.
      if ((await handle.requestPermission?.({ mode: 'readwrite' })) === 'denied') {
        this.toast.show('The browser was not allowed to change that file. Export a copy instead.', 'info', 6000);
        return;
      }
      await this.settle();
      const onDisk = await handle.getFile().catch(() => null);
      if (moved()) return;
      const reasons: OverwriteReason[] = [];
      if (onDisk && this.lastModified && onDisk.lastModified !== this.lastModified) reasons.push('changed');
      if (this.redactions().length > 0 || (this.redacted() && !this.redactionSaved)) reasons.push('redacted');
      if (this.unlocked()) reasons.push('unlocked');
      if (reasons.length > 0 && !(await this.mayOverwrite(reasons))) return;

      if (moved()) return;
      const bytes = await this.finished();
      if (!bytes || moved()) return;
      await this.attempt('Saving…', async () => {
        // The browser writes to a file beside it, and swaps the two only once all of it is written.
        const file = await handle.createWritable();
        try {
          await file.write(new Uint8Array(bytes));
          await file.close();
        } catch (err) {
          await file.abort().catch(() => undefined);
          throw new Error(`Not saved: ${(err as Error).message}`);
        }
        this.lastModified = (await handle.getFile()).lastModified;
        this.keptBytes.set(bytes);
        // The file now is what these would warn about.
        this.unlocked.set(false);
        this.redactionSaved = this.redacted();
        this.toast.show(`Saved ${handle.name}`, 'success');
      });
    } catch (err) {
      this.toast.show(`Not saved: ${(err as Error).message} Export a copy instead.`, 'danger', 8000);
    }
  }

  private mayOverwrite(reasons: OverwriteReason[]): Promise<boolean> {
    this.answerOverwrite?.(false);
    this.overwriting.set(reasons);
    return new Promise((resolve) => (this.answerOverwrite = resolve));
  }

  answerOverwriting(yes: boolean): void {
    this.overwriting.set(null);
    this.answerOverwrite?.(yes);
    this.answerOverwrite = null;
  }

  // --- Scans ---

  /** Looks for pages that are pictures of text or lie on their side, a few at a time so that nothing waits for it. */
  private async surveyPages(): Promise<void> {
    const run = ++this.picturesRun;
    const pictures: number[] = [];
    const turned: PageTurn[] = [];
    const count = this.pages().length;
    // The pages in view are drawn first.
    await new Promise((done) => window.setTimeout(done, 400));
    for (let from = 0; from < count; from += SEARCH_PAGES) {
      if (run !== this.picturesRun) return;
      const some = await this.callWorker<{ pictures: number[]; turned: PageTurn[] }>({
        type: 'surveyPages',
        fromPage: from,
        toPage: from + SEARCH_PAGES
      }).catch(() => null);
      if (run !== this.picturesRun) return;
      pictures.push(...(some?.pictures ?? []));
      turned.push(...(some?.turned ?? []));
    }
    this.pictures.set(pictures);
    this.turned.set(turned);
  }

  /** Reads the words in the pages that are pictures, and lays them unseen over the pages. */
  async readPictures(): Promise<void> {
    const pages = this.pictures();
    if (pages.length === 0) return;
    this.stopping = false;
    await this.change('Getting ready to read…', async () => {
      this.recognising.set(true);
      this.stoppable.set(true);
      let reader: TextReader | null = null;
      try {
        reader = await startReader().catch(() => {
          throw new Error('Text recognition could not be loaded. It needs a connection the first time.');
        });
        const read: { pageIndex: number; lines: ScanLine[] }[] = [];
        const turns: PageTurn[] = [];
        const before = this.pages();
        for (const [i, pageIndex] of pages.entries()) {
          if (this.stopping) break;
          this.busyLabel.set(`Reading page ${pageIndex + 1} (${i + 1} of ${pages.length})`);
          const { width, height } = this.pages()[pageIndex];
          // As a 300 dpi scan has it, which is what the recogniser was made for.
          const scale = Math.min(300 / 72, 5000 / Math.max(width, height));
          const { png } = await this.callWorker<{ png: Uint8Array }>({ type: 'renderPage', pageIndex, scale });
          const { lines, by } = await reader.read(png, scale, !this.holdsPlaced(pageIndex));
          if (lines.length > 0) read.push({ pageIndex, lines });
          if (by) turns.push({ pageIndex, by });
        }
        if (read.length > 0) {
          this.accept(await this.callWorker<EngineResult>({ type: 'addScanText', pages: read, turns }), turns.length > 0);
          this.turnMarks(turns, before);
        }
        await this.surveyPages();
        if (!this.stopping) this.picturesDismissed.set(true);
        if (read.length > 0) {
          const pagesRead = read.length === 1 ? '1 page' : `${read.length} pages`;
          const turned = turns.length === 0 ? '' : ` ${turns.length === 1 ? '1 was' : `${turns.length} were`} turned the right way up.`;
          this.toast.show(`Read ${pagesRead}.${turned} The words can now be searched, copied and redacted. Some may be misread.`, 'success', 7000);
        } else if (!this.stopping) {
          this.toast.show('No words were found in those pictures.', 'info');
        }
      } finally {
        this.recognising.set(false);
        this.stoppable.set(false);
        void reader?.close();
      }
    });
  }

  stopReading(): void {
    this.stopping = true;
    this.busyLabel.set('Stopping after this page…');
  }

  async exportPdf(): Promise<void> {
    await this.settle();
    if (!this.hasDocument() || this.busy()) return;
    const bytes = await this.finished();
    if (!bytes) return;
    const base = this.baseName();
    const outName = `${base}${this.redacted() ? '-redacted' : this.made() ? '' : '-edited'}.pdf`;
    download(bytes, outName);
    this.keptBytes.set(bytes);
    this.toast.show(`Exported ${outName}`, 'success');
  }

  /** The document as it stands, and how large it is. */
  current(): Uint8Array | null {
    return this.currentBytes();
  }
  readonly size = computed(() => this.currentBytes()?.length ?? 0);

  /** Opens the other ways to export, for some pages if any are given. */
  async exportOtherwise(kind: ExportKind = 'smaller', pages: number[] = [], lock?: boolean): Promise<void> {
    await this.settle();
    if (this.hasDocument() && !this.busy()) this.exporting.set({ kind, lock, pages: [...pages].sort((a, b) => a - b) });
  }

  downloadSmaller(bytes: Uint8Array): void {
    const name = `${this.baseName()}-smaller.pdf`;
    download(bytes, name);
    this.toast.show(`Exported ${name}. The document open here is as it was.`, 'success', 5000);
  }

  /** Downloads pages as pictures: one as it is, several in a ZIP. */
  async exportPictures(pages: number[], format: PictureFormat, dpi: number): Promise<void> {
    await this.settle();
    if (this.pendingCount() > 0) return;
    this.stopping = false;
    await this.attempt('Drawing the pages…', async () => {
      const base = this.baseName();
      const digits = String(this.pages().length).length;
      const nameOf = (page: number) => `${base}-page-${String(page + 1).padStart(digits, '0')}.${format}`;
      const draw = (pageIndex: number) => this.callWorker<Uint8Array>({ type: 'renderPicture', pageIndex, dpi, format });
      if (pages.length === 1) {
        download(await draw(pages[0]), nameOf(pages[0]), format === 'png' ? 'image/png' : 'image/jpeg');
        this.toast.show(`Exported ${nameOf(pages[0])}`, 'success');
        return;
      }
      const name = `${base}-pages.zip`;
      const done = await this.zipped(name, pages.length, async (i) => {
        this.busyLabel.set(`Drawing page ${pages[i] + 1} (${i + 1} of ${pages.length})`);
        return { name: nameOf(pages[i]), bytes: await draw(pages[i]) };
      });
      if (done) this.toast.show(`Exported ${pages.length} pictures in ${name}`, 'success');
    });
  }

  listPictures(): Promise<PictureIn[]> {
    return this.callWorker<PictureIn[]>({ type: 'listPictures' });
  }

  /** Downloads the pictures that are in the file, each as good as it is there. */
  async exportImages(pictures: PictureIn[]): Promise<void> {
    await this.settle();
    if (this.pendingCount() > 0 || pictures.length === 0) return;
    this.stopping = false;
    await this.attempt('Taking out the images…', async () => {
      const base = this.baseName();
      const take = async (i: number): Promise<Packed> => {
        const { ref, pages } = pictures[i];
        const { bytes, format } = await this.callWorker<{ bytes: Uint8Array; format: PictureFormat }>({ type: 'takePicture', ref });
        const nth = pictures.slice(0, i + 1).filter((x) => x.pages[0] === pages[0]).length;
        return { name: `${base}-page-${pages[0] + 1}-image-${nth}.${format}`, bytes };
      };
      if (pictures.length === 1) {
        const { name, bytes } = await take(0);
        download(bytes, name, name.endsWith('png') ? 'image/png' : 'image/jpeg');
        this.toast.show(`Exported ${name}`, 'success');
        return;
      }
      const name = `${base}-images.zip`;
      const done = await this.zipped(name, pictures.length, (i) => {
        this.busyLabel.set(`Taking out image ${i + 1} of ${pictures.length}`);
        return take(i);
      });
      if (done) this.toast.show(`Exported ${pictures.length} images in ${name}`, 'success');
    });
  }

  /** Downloads the document as several, in a ZIP. */
  async exportParts(parts: Part[]): Promise<void> {
    await this.settle();
    if (this.pendingCount() > 0 || parts.length === 0) return;
    this.stopping = false;
    await this.attempt('Splitting…', async () => {
      const base = this.baseName();
      const digits = String(parts.length).length;
      const name = `${base}-split.zip`;
      const done = await this.zipped(name, parts.length, async (i) => {
        this.busyLabel.set(`Making file ${i + 1} of ${parts.length}`);
        // Numbered, so that they stay in order and no two share a name.
        return {
          name: `${base} ${String(i + 1).padStart(digits, '0')} ${parts[i].name}.pdf`,
          bytes: await this.callWorker<Uint8Array>({ type: 'extractPages', pageIndices: parts[i].pages })
        };
      });
      if (done) this.toast.show(`Exported ${parts.length} ${parts.length === 1 ? 'PDF' : 'PDFs'} in ${name}`, 'success');
    });
  }

  /** Downloads a copy that is flattened, or opens only with a password. */
  async exportProtected(flatten: boolean, password: string): Promise<void> {
    await this.settle();
    if (this.pendingCount() > 0) return;
    await this.attempt('Making the copy…', async () => {
      const bytes = await this.callWorker<Uint8Array>({ type: 'protectedCopy', flatten, password });
      const name = `${this.baseName()}-${password ? 'protected' : 'flattened'}.pdf`;
      download(bytes, name);
      this.toast.show(`Exported ${name}. The document open here is as it was.`, 'success', 5000);
    });
  }

  /** Makes files one by one and downloads them as a ZIP, unless stopped on the way. */
  private async zipped(name: string, count: number, make: (i: number) => Promise<Packed>): Promise<boolean> {
    this.stoppable.set(true);
    let stopped = false;
    const halted = () => this.stopping;
    try {
      const files = async function* (): AsyncGenerator<Packed> {
        for (let i = 0; i < count; i++) {
          stopped = halted();
          if (stopped) return;
          yield await make(i);
        }
      };
      const zip = await zipOf(files());
      if (stopped) {
        this.toast.show('Stopped. Nothing was exported.', 'info');
        return false;
      }
      download(zip, name, 'application/zip');
      return true;
    } finally {
      this.stoppable.set(false);
    }
  }

  private baseName(): string {
    return (this.filename() ?? 'document.pdf').replace(/\.pdf$/i, '');
  }

  /** Opens the browser's own print window on the document as it stands. */
  async printPdf(): Promise<void> {
    await this.settle();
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
    await this.settle();
    this.noteDraft.set(null);
    this.fieldHeld.set(null);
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
        if (samePages) void this.surveyPages();
        else this.selectPage(snap.activePageIndex);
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
      signatures: this.signatures(),
      activePageIndex: this.activePageIndex(),
      redacted: this.redacted()
    };
  }

  private restore(snap: HistorySnapshot): void {
    this.redactions.set(snap.redactions);
    this.textEdits.set(snap.textEdits);
    this.signatures.set(snap.signatures);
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
    this.signatures.update(move);
  }

  /** Takes on the engine's new version of the document. An earlier check no longer describes it. */
  private accept(res: EngineResult, pagesMoved = false): void {
    this.currentBytes.set(res.bytes);
    this.summary.set(res.summary);
    this.version.update((v) => v + 1);
    if (pagesMoved) {
      this.layoutVersion.update((v) => v + 1);
      this.cropBox.set(null);
      this.fieldHeld.set(null);
    }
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
    await this.settle();
    if (this.busy()) return;
    const undo = this.undoStack();
    const redo = this.redoStack();
    this.pushUndo();
    const before = this.currentBytes();
    await this.attempt(label, async () => {
      await fn();
      await this.afterChange();
    });
    // Nothing to undo, if it failed or came to nothing.
    if (this.currentBytes() === before) {
      this.undoStack.set(undo);
      this.redoStack.set(redo);
    }
  }

  /** Runs one thing at a time, showing what it is and, if it fails, why. */
  private attempt(label: string, fn: () => Promise<void>): Promise<boolean> {
    if (this.busy()) return Promise.resolve(false);
    this.busy.set(true);
    this.busyLabel.set(label);
    const run = this.run(fn);
    this.changing = run;
    return run;
  }

  private async run(fn: () => Promise<void>): Promise<boolean> {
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

  /** Brings a file to the front: a new one, unless it is given the id of one that was put away. */
  private resetSessionState(filename: string, bytes: Uint8Array, summary: DocumentSummary, id: string = crypto.randomUUID()): void {
    this.park();
    this.parked.update((all) => {
      const left = new Map(all);
      left.delete(id);
      return left;
    });
    this.order.update((list) => (list.includes(id) ? list : [...list, id]));
    this.activeId.set(id);
    this.reading = { pageIndex: 0, y: 0 };
    this.searchRun++;
    this.picturesRun++;
    this.pictures.set([]);
    this.turned.set([]);
    this.findOpen.set(false);
    this.searchBusy.set(false);
    this.activeTool.set('select');
    this.version.update((v) => v + 1);
    this.layoutVersion.update((v) => v + 1);
    this.filename.set(filename);
    this.currentBytes.set(bytes);
    this.keptBytes.set(bytes);
    this.handle.set(null);
    this.lastModified = 0;
    this.redactionSaved = false;
    this.unlocked.set(false);
    this.made.set(false);
    this.picturesDismissed.set(false);
    this.turnedDismissed.set(false);
    this.redacted.set(false);
    this.summary.set(summary);
    this.activePageIndex.set(0);
    this.destination.set({ pageIndex: 0, y: 0 });
    this.fit.set('auto');
    this.redactions.set([]);
    this.textEdits.set([]);
    this.clearDrafts();
    this.searchMatches.set([]);
    this.searchQuery.set('');
    this.lastVerification.set(null);
    this.undoStack.set([]);
    this.redoStack.set([]);
  }
}
