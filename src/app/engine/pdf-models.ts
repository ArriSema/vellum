export type PdfRect = [number, number, number, number]; // [x0, y0, x1, y1] in MuPDF display space (top-left origin, points)

export type ToolMode =
  | 'select'
  | 'pan'
  | 'highlight'
  | 'underline'
  | 'strikeout'
  | 'comment'
  | 'text'
  | 'sign'
  | 'crop'
  | 'field'
  | 'blackout'
  | 'erase'
  | 'search'
  | 'pages'
  | 'metadata';

export type RedactionMode = 'blackout' | 'erase';

export type PdfFontFamily = 'Helv' | 'TiRo' | 'Cour';

export interface PageInfo {
  index: number;
  width: number;
  height: number;
  rotation: number;
  /** Whether part of it is out of sight, past the edge it is shown to. */
  cropped: boolean;
}

/** A file to be made part of a document. Pictures are JPEG or PNG: others are turned into one of those first. */
export interface SourceFile {
  name: string;
  kind: 'pdf' | 'picture';
  bytes: Uint8Array;
}

export type PictureFormat = 'jpg' | 'png';

/** How much smaller to make a PDF: so that it still prints well, or as small as it will go. */
export type SmallerLevel = 'good' | 'least';

/** A page whose words do not run across it, and how far to turn it (degrees clockwise) so that they do. */
export interface PageTurn {
  pageIndex: number;
  by: 90 | -90 | 180;
}

export interface PageTextLine {
  id: string;
  pageIndex: number;
  text: string;
  rect: PdfRect;
  fontSize: number;
  fontName: string;
  colorHex: string;
  /** Where its first letter stands, the direction it runs in (degrees clockwise) and how far. */
  origin: [number, number];
  angle: number;
  length: number;
}

/** A link on a page: to an address, or to a place in the document. */
export interface PageLink {
  rect: PdfRect;
  href: string | null;
  target: PagePlace | null;
}

export interface PagePlace {
  pageIndex: number;
  /** Points down from the top of the page. */
  y: number;
  /** What to bring into view there, if it is not already. */
  reveal?: PdfRect;
}

export interface OutlineEntry {
  title: string;
  target: PagePlace | null;
  children: OutlineEntry[];
}

export interface PageImageBlock {
  pageIndex: number;
  rect: PdfRect;
}

export interface PageStructure {
  pageIndex: number;
  lines: PageTextLine[];
  images: PageImageBlock[];
  links: PageLink[];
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
  /** The middle of each matched letter: what is removed as text, so that its neighbours are not. */
  textRects?: PdfRect[];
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
  /** Set in the document's own font if that has the letters; `font` is the look-alike used if not. */
  original?: boolean;
  /** How far a replacement has been moved from where the old words stood. */
  shift?: [number, number];
  look?: TextLook;
  /** What the document's own font lacks of the new words. */
  missing?: string;
}

/** How a line looks on the page, for words typed over it to look the same. */
export interface TextLook {
  /** Where its first letter stands, from the corner of the edit's box. */
  stand: [number, number];
  /** The direction it runs in, in degrees clockwise. */
  angle: number;
  /** Its own font's name and style, and how much wider it sets the line than the browser does. */
  family: string;
  bold: boolean;
  slanted: boolean;
  stretch: number;
  /** The colour behind it. */
  backing: string;
}

/** A signature waiting to be drawn into the page. */
export interface SignatureItem {
  id: string;
  pageIndex: number;
  rect: PdfRect;
  /** A PNG, with nothing behind the ink. */
  image: Uint8Array;
  url: string;
}

export type MarkupKind = 'Highlight' | 'Underline' | 'StrikeOut';

/** Letters of a line, by the line's place in the page's list of lines. */
export interface TextSpan {
  pageIndex: number;
  line: number;
  start: number;
  end: number;
}

/** An annotation in the file: a highlight, a comment, or whatever another program put there. */
export interface PageNote {
  pageIndex: number;
  /** Its place among the page's annotations. */
  index: number;
  type: string;
  rect: PdfRect;
  /** The parts of the page it covers, for a highlight over several lines. */
  areas: PdfRect[];
  contents: string;
  colorHex: string;
}

export interface FormField {
  pageIndex: number;
  /** Its place among the page's fields. */
  index: number;
  name: string;
  label: string;
  kind: 'text' | 'checkbox' | 'radio' | 'choice';
  rect: PdfRect;
  value: string;
  checked: boolean;
  multiline: boolean;
  password: boolean;
  maxLength: number;
  options: { value: string; label: string }[];
}

/** A picture in the file: its number there, the pages that show it, and its size in dots. */
export interface PictureIn {
  ref: number;
  pages: number[];
  width: number;
  height: number;
}

/** The kinds of field that can be put on a page. */
export type NewFieldKind = 'text' | 'checkbox' | 'choice';

/** A line of words read from a picture of text, in points on the page. */
export interface ScanLine {
  top: number;
  bottom: number;
  /** Where the letters stand, at the line's left and right ends. */
  baseline: [number, number, number, number];
  words: { letters: { ch: string; x0: number; x1: number }[] }[];
}

export interface SearchMatch {
  id: string;
  pageIndex: number;
  text: string;
  context: string;
  rect: PdfRect;
  textRects: PdfRect[];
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
  /** Redacted words still found in the file's details, bookmarks, comments, fields or tags. */
  hiddenTerms: string[];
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
  outline: OutlineEntry[];
  notes: PageNote[];
  fields: FormField[];
  byteLength: number;
}

export interface PiiPreset {
  id: string;
  label: string;
  pattern: string;
  description: string;
  caseSensitive?: boolean;
}

export const PII_PRESETS: PiiPreset[] = [
  {
    id: 'email',
    label: 'Emails',
    pattern: '[A-Za-z0-9._%+\\-]+@[A-Za-z0-9.\\-]+\\.[A-Za-z]{2,}',
    description: 'Email addresses'
  },
  {
    id: 'phone',
    label: 'Phone numbers',
    // International (+27 82 …), then national with a leading 0, then US style. Never part of a longer number.
    pattern:
      '(?<![\\w+])(?:\\+\\d{1,3}(?:[\\s.\\-]?\\(?\\d{1,5}\\)?){2,5}|(?!\\d{12})\\(?0\\d{1,4}\\)?(?:[\\s.\\-]?\\d{3,4}){2}|\\(?\\d{3}\\)?[\\s.\\-]\\d{3}[\\s.\\-]\\d{4})(?!\\d)',
    description: 'Local and international phone numbers'
  },
  {
    id: 'id-number',
    label: 'ID / SSN',
    pattern: '\\b(?:\\d{13}|\\d{6} \\d{4} \\d{3}|\\d{3}-\\d{2}-\\d{4})\\b',
    description: '13-digit SA IDs and US SSNs'
  },
  {
    id: 'card',
    label: 'Card numbers',
    pattern: '\\b(?:(?:\\d{4}[\\s\\-]?){3}\\d{4}|3[47]\\d{2}[\\s\\-]?\\d{6}[\\s\\-]?\\d{5})\\b',
    description: '16-digit payment card numbers, and 15-digit American Express'
  },
  {
    id: 'account',
    label: 'Account / Ref',
    // The code must hold a digit, so that words such as Reference and Accountant are not taken for one.
    pattern:
      '\\b(?:(?:ACC|Acc|acc|REF|Ref|ref)[\\s:.\\-]{0,2}(?=[A-Za-z0-9\\-]*\\d)[A-Za-z0-9\\-]{5,22}|[A-Z]{2}\\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?)\\b',
    description: 'Account and reference codes, and IBANs',
    caseSensitive: true
  },
  {
    id: 'currency',
    label: 'Amounts',
    pattern: '(?<![A-Za-z])(?:R|ZAR|USD|EUR|GBP|US\\$|\\$|€|£)\\s?\\d+(?:[.,\\s]\\d{3})*(?:[.,]\\d{1,2})?(?!\\d)',
    description: 'Monetary figures',
    caseSensitive: true
  }
];

export const BLACKOUT_COLORS = [
  { name: 'Ink Black', hex: '#000000' },
  { name: 'Slate', hex: '#1B2230' },
  { name: 'Lattice Blue', hex: '#2B5FA8' },
  { name: 'Crimson', hex: '#B3261E' }
] as const;

export const MARKUP_COLORS = [
  { name: 'Yellow', hex: '#FFD54A' },
  { name: 'Green', hex: '#8FD694' },
  { name: 'Blue', hex: '#8EBBF0' },
  { name: 'Red', hex: '#E5675E' }
] as const;

/** For lines under or through words, which are too thin for the colours above. */
export const LINE_COLORS = [
  { name: 'Black', hex: '#000000' },
  { name: 'Red', hex: '#C5221F' },
  { name: 'Blue', hex: '#1A5FB4' },
  { name: 'Green', hex: '#1E7B34' }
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

/** Text being written, on the page it was started on. */
export interface TextDraft {
  pageIndex: number;
  editingId?: string;
  kind: 'add' | 'replace';
  originalRect?: PdfRect;
  rect: PdfRect;
  text: string;
  font: PdfFontFamily;
  fontSize: number;
  colorHex: string;
  original?: boolean;
  /** What the document's own font lacks of the new words. */
  missing?: string;
  look?: TextLook;
  /** What it said when it was opened, to tell whether anything has changed. */
  was?: string;
  /** Where to put the cursor: before which letter. */
  caret: number;
}
