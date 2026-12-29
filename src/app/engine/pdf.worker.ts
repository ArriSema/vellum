/// <reference lib="webworker" />

import { MuPdfCore, MuPdfModule, PasswordError } from './mupdf-core';
import type { PdfMetadata, RedactionMark, SanitizeOptions, TextEditItem } from './pdf-models';

type WorkerCommand =
  | { type: 'init' }
  | { type: 'loadBytes'; bytes: Uint8Array; password?: string }
  | { type: 'loadSample' }
  | { type: 'renderPage'; pageIndex: number; scale: number }
  | { type: 'getPageStructure'; pageIndex: number }
  | { type: 'search'; query: string; regex: boolean; caseSensitive: boolean; fromPage: number; toPage: number }
  | { type: 'applyEdits'; redactions: RedactionMark[]; textEdits: TextEditItem[]; sanitize?: SanitizeOptions }
  | { type: 'rotatePage'; pageIndex: number; deltaDegrees: 90 | -90 }
  | { type: 'reorderPages'; newOrder: number[] }
  | { type: 'deletePage'; pageIndex: number }
  | { type: 'duplicatePage'; pageIndex: number }
  | { type: 'insertBlankPage'; afterIndex: number }
  | { type: 'mergePdf'; otherBytes: Uint8Array; insertAt?: number }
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
        const applied = core.applyEditsAndRedactions(command.redactions, command.textEdits, command.sanitize);
        applied.verification.sha256 = await sha256Hex(applied.bytes);
        result = applied;
        break;
      }
      case 'rotatePage':
        result = core.rotatePage(command.pageIndex, command.deltaDegrees);
        break;
      case 'reorderPages':
        result = core.reorderPages(command.newOrder);
        break;
      case 'deletePage':
        result = core.deletePage(command.pageIndex);
        break;
      case 'duplicatePage':
        result = core.duplicatePage(command.pageIndex);
        break;
      case 'insertBlankPage':
        result = core.insertBlankPage(command.afterIndex);
        break;
      case 'mergePdf':
        result = core.mergePdfBytes(command.otherBytes, command.insertAt);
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
