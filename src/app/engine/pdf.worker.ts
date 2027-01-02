/// <reference lib="webworker" />

import { FieldChange } from './form-build';
import { OutlineEdit } from './page-crop';
import { heicToJpeg } from './heic';
import { MuPdfCore, MuPdfModule, PasswordError } from './mupdf-core';
import type {
  MarkupKind,
  PageNote,
  PageTurn,
  NewFieldKind,
  PictureFormat,
  SmallerLevel,
  SourceFile,
  PdfMetadata,
  PdfRect,
  RedactionMark,
  SanitizeOptions,
  ScanLine,
  SignatureItem,
  TextEditItem,
  TextSpan
} from './pdf-models';

type WorkerCommand =
  | { type: 'init' }
  | { type: 'loadBytes'; bytes: Uint8Array; password?: string }
  | { type: 'loadSample' }
  | { type: 'renderPage'; pageIndex: number; scale: number }
  | { type: 'getPageStructure'; pageIndex: number }
  | { type: 'search'; query: string; regex: boolean; caseSensitive: boolean; fromPage: number; toPage: number }
  | { type: 'applyEdits'; redactions: RedactionMark[]; textEdits: TextEditItem[]; signatures: SignatureItem[]; sanitize?: SanitizeOptions }
  | { type: 'fillField'; pageIndex: number; index: number; name: string; value: string | boolean }
  | { type: 'addMarkup'; kind: MarkupKind; spans: TextSpan[]; colorHex: string; contents?: string }
  | { type: 'locateSpans'; spans: TextSpan[] }
  | { type: 'addComment'; pageIndex: number; at: [number, number]; contents: string; colorHex: string }
  | { type: 'changeNote'; note: Pick<PageNote, 'pageIndex' | 'index' | 'type'>; change: { contents?: string; colorHex?: string } | null }
  | { type: 'surveyPages'; fromPage: number; toPage: number }
  | { type: 'turnPages'; turns: PageTurn[] }
  | { type: 'addScanText'; pages: { pageIndex: number; lines: ScanLine[] }[]; turns?: PageTurn[] }
  | { type: 'missingLetters'; pageIndex: number; area: PdfRect; text: string }
  | { type: 'reorderPages'; newOrder: number[] }
  | { type: 'deletePages'; pageIndices: number[] }
  | { type: 'duplicatePage'; pageIndex: number }
  | { type: 'insertBlankPage'; afterIndex: number }
  | { type: 'cropPages'; pageIndices: number[]; box: PdfRect; remove: boolean }
  | { type: 'uncropPages'; pageIndices: number[] }
  | { type: 'addField'; pageIndex: number; kind: NewFieldKind; rect: PdfRect }
  | { type: 'changeField'; pageIndex: number; index: number; name: string; change: FieldChange }
  | { type: 'deleteField'; pageIndex: number; index: number; name: string }
  | { type: 'editOutline'; edit: OutlineEdit }
  | { type: 'protectedCopy'; flatten: boolean; password: string }
  | { type: 'combineFiles' | 'addFiles'; files: SourceFile[] }
  | { type: 'renderPicture'; pageIndex: number; dpi: number; format: PictureFormat }
  | { type: 'listPictures' }
  | { type: 'takePicture'; ref: number }
  | { type: 'heicToJpeg'; bytes: Uint8Array }
  | { type: 'compress'; bytes: Uint8Array; level: SmallerLevel }
  | { type: 'extractPages'; pageIndices: number[] }
  | { type: 'updateMetadata'; fields: Partial<Pick<PdfMetadata, 'title' | 'author' | 'subject' | 'keywords' | 'creator' | 'producer'>> }
  | { type: 'scrubMetadata'; options: SanitizeOptions }
  | { type: 'getBytes' };

interface WorkerRequest {
  id: number;
  command: WorkerCommand;
}

let corePromise: Promise<MuPdfCore> | null = null;

async function getCore(): Promise<MuPdfCore> {
  if (!corePromise) {
    corePromise = (async () => {
      const base = self.location.origin;
      (globalThis as Record<string, unknown>)['$libmupdf_wasm_Module'] = {
        locateFile: (path: string) => new URL(`/mupdf/${path}`, base).href
      };
      const moduleUrl = new URL('/mupdf/mupdf.js', base).href;
      // Indirect dynamic import keeps mupdf.js + mupdf-wasm.wasm out of the JS bundle
      const mod = (await (new Function('u', 'return import(u)')(moduleUrl) as Promise<MuPdfModule>));
      return new MuPdfCore(mod);
    })();
  }
  return corePromise;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  try {
    const copy = new Uint8Array(bytes);
    const hashBuf = await crypto.subtle.digest('SHA-256', copy);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return '';
  }
}

addEventListener('message', async (event: MessageEvent<WorkerRequest>) => {
  const { id, command } = event.data;
  try {
    const core = await getCore();
    let result: unknown;

    switch (command.type) {
      case 'init':
        result = { ready: true };
        break;
      case 'loadBytes':
        // The bytes go back too: they are not those sent if a password was taken off.
        result = { summary: core.loadBytes(command.bytes, command.password), bytes: core.getBytes() };
        break;
      case 'loadSample':
        result = core.loadSampleDocument();
        break;
      case 'renderPage':
        result = core.renderPagePng(command.pageIndex, command.scale);
        break;
      case 'getPageStructure':
        result = core.getPageStructure(command.pageIndex);
        break;
      case 'search':
        result = core.searchDocument(
          command.query,
          { regex: command.regex, caseSensitive: command.caseSensitive },
          command.fromPage,
          command.toPage
        );
        break;
      case 'applyEdits': {
        const applied = core.applyEditsAndRedactions(command.redactions, command.textEdits, command.sanitize, command.signatures);
        applied.verification.sha256 = await sha256Hex(applied.bytes);
        result = applied;
        break;
      }
      case 'fillField':
        result = core.fillField(command.pageIndex, command.index, command.name, command.value);
        break;
      case 'addMarkup':
        result = core.addMarkup(command.kind, command.spans, command.colorHex, command.contents);
        break;
      case 'locateSpans':
        result = core.locateSpans(command.spans);
        break;
      case 'addComment':
        result = core.addComment(command.pageIndex, command.at, command.contents, command.colorHex);
        break;
      case 'changeNote':
        result = core.changeNote(command.note, command.change);
        break;
      case 'surveyPages':
        result = {
          pictures: core.findPictures(command.fromPage, command.toPage),
          turned: core.findTurned(command.fromPage, command.toPage)
        };
        break;
      case 'turnPages':
        result = core.turnPages(command.turns);
        break;
      case 'addScanText':
        result = core.addScanText(command.pages, command.turns);
        break;
      case 'missingLetters':
        result = core.missingLetters(command.pageIndex, command.area, command.text);
        break;
      case 'reorderPages':
        result = core.reorderPages(command.newOrder);
        break;
      case 'deletePages':
        result = core.deletePages(command.pageIndices);
        break;
      case 'duplicatePage':
        result = core.duplicatePage(command.pageIndex);
        break;
      case 'insertBlankPage':
        result = core.insertBlankPage(command.afterIndex);
        break;
      case 'cropPages':
        result = core.cropPages(command.pageIndices, command.box, command.remove);
        break;
      case 'uncropPages':
        result = core.uncropPages(command.pageIndices);
        break;
      case 'addField':
        result = core.addField(command.pageIndex, command.kind, command.rect);
        break;
      case 'changeField':
        result = core.changeField(command.pageIndex, command.index, command.name, command.change);
        break;
      case 'deleteField':
        result = core.deleteField(command.pageIndex, command.index, command.name);
        break;
      case 'editOutline':
        result = core.editOutline(command.edit);
        break;
      case 'protectedCopy':
        result = core.protectedCopy(command);
        break;
      case 'combineFiles':
        result = core.combineFiles(command.files);
        break;
      case 'addFiles':
        result = core.addFiles(command.files);
        break;
      case 'renderPicture':
        result = core.renderPicture(command.pageIndex, command.dpi, command.format);
        break;
      case 'listPictures':
        result = core.listPictures();
        break;
      case 'takePicture':
        result = core.takePicture(command.ref);
        break;
      case 'heicToJpeg':
        result = await heicToJpeg(core.mupdf, command.bytes);
        break;
      case 'compress':
        result = core.compress(command.bytes, command.level, (done, of) => postMessage({ id, progress: done / of }));
        break;
      case 'extractPages':
        result = core.extractPages(command.pageIndices);
        break;
      case 'updateMetadata':
        result = core.updateMetadata(command.fields);
        break;
      case 'scrubMetadata':
        result = core.scrubMetadata(command.options);
        break;
      case 'getBytes':
        result = core.getBytes();
        break;
    }

    postMessage({ id, ok: true, result });
  } catch (err) {
    postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err), code: err instanceof PasswordError ? err.code : undefined });
  }
});
