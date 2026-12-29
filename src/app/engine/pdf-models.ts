export type PdfRect = [number, number, number, number]; // [x0, y0, x1, y1] in MuPDF display space (top-left origin, points)

export type ToolMode = 'select' | 'blackout' | 'erase' | 'text' | 'search' | 'pages' | 'metadata';

export type RedactionMode = 'blackout' | 'erase';

export type PdfFontFamily = 'Helv' | 'TiRo' | 'Cour';

export interface PageInfo {
  index: number;
  width: number;
  height: number;
  rotation: number;
}

export interface PageTextLine {
  id: string;
  pageIndex: number;
  text: string;
  rect: PdfRect;
  fontSize: number;
  fontName: string;
  colorHex: string;
}

export interface PageImageBlock {
  pageIndex: number;
  rect: PdfRect;
}

export interface PageStructure {
  pageIndex: number;
  lines: PageTextLine[];
  images: PageImageBlock[];
}

export interface RedactionMark {
  id: string;
  pageIndex: number;
  rect: PdfRect;
  mode: RedactionMode;
  colorHex: string;
  label: string;
  source: 'manual' | 'search';
  matchedText?: string;
}

export interface TextEditItem {
  id: string;
  pageIndex: number;
  kind: 'add' | 'replace';
  /** Present when editing an existing text line so MuPDF erases the original glyphs first. */
  originalRect?: PdfRect;
  rect: PdfRect;
  text: string;
  font: PdfFontFamily;
  fontSize: number;
  colorHex: string;
}

export interface SearchMatch {
  id: string;
  pageIndex: number;
  text: string;
  context: string;
  rect: PdfRect;
}

export interface PdfMetadata {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  creationDate: string;
  modDate: string;
  hasXmp: boolean;
  xmpByteLength: number;
  annotationCount: number;
  formFieldCount: number;
  embeddedFileCount: number;
  hasOutlines: boolean;
  hasJavaScript: boolean;
  pageCount: number;
  byteLength: number;
}

export interface SanitizeOptions {
  scrubInfo: boolean;
  scrubXmp: boolean;
  scrubAnnotations: boolean;
  scrubFormFields: boolean;
  scrubOutlines: boolean;
  scrubEmbeddedFiles: boolean;
  scrubJavaScript: boolean;
}

export interface VerificationReport {
  verified: boolean;
  checkedTerms: number;
  leakedTerms: string[];
  checkedRegions: number;
  leakedRegions: number;
  metadataClean: boolean;
  outputByteLength: number;
  sha256: string;
}

export interface DocumentSummary {
  pageCount: number;
  pages: PageInfo[];
  metadata: PdfMetadata;
  byteLength: number;
}

export interface PiiPreset {
  id: string;
  label: string;
  pattern: string;
  description: string;
}

export const PII_PRESETS: PiiPreset[] = [
  {
    id: 'email',
    label: 'Emails',
    pattern: '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}',
    description: 'Email addresses'
  },
  {
    id: 'phone',
    label: 'Phone numbers',
    pattern: '(?:\\+?\\d{1,3}[\\s.-]?)?(?:\\(?\\d{2,4}\\)?[\\s.-]?)\\d{3}[\\s.-]?\\d{4}',
    description: 'Local and international phone numbers'
  },
  {
    id: 'id-number',
    label: 'ID / SSN',
    pattern: '\\b(?:\\d{13}|\\d{3}-\\d{2}-\\d{4})\\b',
    description: '13-digit SA IDs and US SSNs'
  },
  {
    id: 'card',
    label: 'Card numbers',
    pattern: '\\b(?:\\d{4}[\\s-]?){3}\\d{4}\\b',
    description: '16-digit payment card numbers'
  },
  {
    id: 'account',
    label: 'Account / Ref',
    pattern: '\\b(?:ACC|IBAN|REF)[\\s:-]?[A-Z0-9-]{6,22}\\b',
    description: 'Account, IBAN, and reference codes'
  },
  {
    id: 'currency',
    label: 'Amounts',
    pattern: '(?:R|ZAR|USD|\\$|€|£)\\s?\\d{1,3}(?:[,\\s]\\d{3})*(?:\\.\\d{2})?',
    description: 'Monetary figures'
  }
];

export const BLACKOUT_COLORS = [
  { name: 'Ink Black', hex: '#000000' },
  { name: 'Slate', hex: '#1B2230' },
  { name: 'Lattice Blue', hex: '#2B5FA8' },
  { name: 'Crimson', hex: '#B3261E' }
] as const;

export const EXEMPTION_PRESETS = ['', 'REDACTED', 'CONFIDENTIAL', 'POPIA', 'PRIVILEGED', 'PII'] as const;

export const DEFAULT_SANITIZE_OPTIONS: SanitizeOptions = {
  scrubInfo: true,
  scrubXmp: true,
  scrubAnnotations: true,
  scrubFormFields: true,
  scrubOutlines: true,
  scrubEmbeddedFiles: true,
  scrubJavaScript: true
};

export function hexToRgbUnit(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  if (clean.length !== 6) return [0, 0, 0];
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((v) => Number.isNaN(v))) return [0, 0, 0];
  return [r / 255, g / 255, b / 255];
}

export function rgbUnitToHex(color: number[] | undefined): string {
  if (!color || color.length === 0) return '#1B2230';
  let r = 0;
  let g = 0;
  let b = 0;
  if (color.length === 1) {
    r = g = b = Math.round(clamp01(color[0]) * 255);
  } else if (color.length >= 3) {
    r = Math.round(clamp01(color[0]) * 255);
    g = Math.round(clamp01(color[1]) * 255);
    b = Math.round(clamp01(color[2]) * 255);
  }
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function toHex(n: number): string {
  return n.toString(16).padStart(2, '0').toUpperCase();
}
