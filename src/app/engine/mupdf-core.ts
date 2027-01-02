import type * as MuPdfNamespace from 'mupdf';
import {
  DEFAULT_SANITIZE_OPTIONS,
  DocumentSummary,
  FormField,
  MarkupKind,
  NewFieldKind,
  PageNote,
  PageImageBlock,
  PageInfo,
  PageStructure,
  OutlineEntry,
  PageLink,
  PagePlace,
  PageTextLine,
  PageTurn,
  PictureFormat,
  PictureIn,
  PdfMetadata,
  PdfRect,
  RedactionMark,
  SanitizeOptions,
  ScanLine,
  SearchMatch,
  SignatureItem,
  SmallerLevel,
  SourceFile,
  TextEditItem,
  TextSpan,
  VerificationReport,
  hexToRgbUnit,
  rgbUnitToHex
} from './pdf-models';

import { compressed } from './compress';
import { FieldChange, addField, changeField, deleteField } from './form-build';
import { copyPages, leaveForm } from './page-copy';
import { OutlineEdit, editOutline, isCropped, lettersOutside, settleEdge, showWhole, stripOutside } from './page-crop';
import { entry, listOf, setAnnots } from './pdf-objects';
import { pictureOut, picturesIn } from './pictures-in';
import { isJpeg, plainJpeg, uprightMatrix } from './jpeg';

export type MuPdfModule = typeof MuPdfNamespace;

interface CharEntry {
  ch: string;
  rect: PdfRect;
  /** Where the letter stands on its line. */
  origin: [number, number];
}

interface LineEntry {
  text: string;
  chars: CharEntry[];
  rect: PdfRect;
  fontSize: number;
  fontName: string;
  colorHex: string;
}

/**
 * Pure MuPDF WASM document engine. Runs inside a browser Web Worker in production
 * and directly in Node during Vitest verification tests.
 */
export class MuPdfCore {
  private doc: MuPdfNamespace.PDFDocument | null = null;
  private currentBytes: Uint8Array = new Uint8Array();

  constructor(readonly mupdf: MuPdfModule) {}

  /**
   * Opens a PDF. One that needs a password is unlocked with it and kept unlocked from then on (`getBytes` gives the
   * unlocked file), as every later change saves and reopens it.
   */
  loadBytes(bytes: Uint8Array, password?: string): DocumentSummary {
    let copy: Uint8Array = new Uint8Array(bytes);
    let raw = this.mupdf.Document.openDocument(copy, 'application/pdf');
    if (raw.needsPassword()) {
      if (password === undefined) throw new PasswordError('This PDF needs a password to open.');
      if (raw.authenticatePassword(password) === 0) throw new PasswordError('That password does not open this PDF.');
      copy = new Uint8Array(raw.asPDF()!.saveToBuffer('encrypt=none').asUint8Array());
      raw = this.mupdf.Document.openDocument(copy, 'application/pdf');
    }
    const pdf = raw.asPDF();
    if (!pdf) {
      throw new Error('The selected file could not be opened as a PDF document.');
    }
    const previous = { doc: this.doc, bytes: this.currentBytes };
    this.doc = pdf;
    this.currentBytes = copy;
    try {
      const summary = this.getSummary();
      if (summary.pageCount === 0) throw new Error('This PDF has no pages.');
      return summary;
    } catch (err) {
      this.doc = previous.doc;
      this.currentBytes = previous.bytes;
      throw err;
    }
  }

  /**
   * Runs a change to the document. If it fails part of the way, the document
   * goes back to its last saved bytes, so half a change is never kept.
   */
  private atomically<T>(change: () => T): T {
    const bytes = this.currentBytes;
    try {
      return change();
    } catch (err) {
      this.doc = this.mupdf.Document.openDocument(bytes, 'application/pdf').asPDF();
      this.currentBytes = bytes;
      throw err;
    }
  }

  /**
   * Generates a realistic 3-page confidential sample PDF complete with PII,
   * an embedded raster seal image (for testing true image redaction), and
   * populated Info + XMP metadata (for testing metadata scrubbing).
   */
  loadSampleDocument(): { summary: DocumentSummary; bytes: Uint8Array; filename: string } {
    const doc = new this.mupdf.PDFDocument();
    const helv = doc.addSimpleFont(new this.mupdf.Font('Helvetica'));
    const helvBold = doc.addSimpleFont(new this.mupdf.Font('Helvetica-Bold'));
    const cour = doc.addSimpleFont(new this.mupdf.Font('Courier'));

    // Create a crisp 96x96 RGB raster seal image to demonstrate true image pixel stripping
    const sealSize = 96;
    const sealPix = new this.mupdf.Pixmap(this.mupdf.ColorSpace.DeviceRGB, [0, 0, sealSize, sealSize], false);
    const pixels = sealPix.getPixels();
    for (let y = 0; y < sealSize; y++) {
      for (let x = 0; x < sealSize; x++) {
        const dx = x - sealSize / 2;
        const dy = y - sealSize / 2;
        const dist = Math.sqrt(dx * dx + dy * dy);
        const idx = (y * sealSize + x) * 3;
        if (dist < 42 && dist > 34) {
          pixels[idx] = 43;
          pixels[idx + 1] = 95;
          pixels[idx + 2] = 168;
        } else if (dist <= 34) {
          pixels[idx] = 232;
          pixels[idx + 1] = 239;
          pixels[idx + 2] = 249;
          if (Math.abs(dy) < 5 && Math.abs(dx) < 22) {
            pixels[idx] = 179;
            pixels[idx + 1] = 38;
            pixels[idx + 2] = 30;
          }
        } else {
          pixels[idx] = 255;
          pixels[idx + 1] = 255;
          pixels[idx + 2] = 255;
        }
      }
    }
    const sealImg = new this.mupdf.Image(sealPix);
    const sealRef = doc.addImage(sealImg);

    const makeResources = (withImage: boolean) => {
      const res = doc.newDictionary();
      const fonts = doc.newDictionary();
      fonts.put('F1', helv);
      fonts.put('F2', helvBold);
      fonts.put('F3', cour);
      res.put('Font', fonts);
      if (withImage) {
        const xobj = doc.newDictionary();
        xobj.put('Im1', sealRef);
        res.put('XObject', xobj);
      }
      return res;
    };

    // Page 1: Client Settlement Summary with PII + embedded seal image
    const p1Lines = [
      '0.106 0.133 0.188 rg',
      'BT /F2 20 Tf 56 734 Td (CONFIDENTIAL SETTLEMENT AGREEMENT) Tj ET',
      '0.29 0.31 0.37 rg',
      'BT /F1 10 Tf 56 714 Td (Matter Reference: REF-2026-88412-ZA   |   Classification: Restricted) Tj ET',
      '0.90 0.89 0.86 RG 1 w 56 700 m 556 700 l S',
      '0.106 0.133 0.188 rg',
      'BT /F2 12 Tf 56 672 Td (1. Party Details) Tj ET',
      'BT /F1 11 Tf 56 650 Td (Primary Claimant: Thabo Mokoena) Tj ET',
      'BT /F1 11 Tf 56 632 Td (South African ID Number: 8804195124083) Tj ET',
      'BT /F1 11 Tf 56 614 Td (Contact Email: thabo.mokoena@example.co.za) Tj ET',
      'BT /F1 11 Tf 56 596 Td (Direct Telephone: +27 82 555 0194) Tj ET',
      'BT /F1 11 Tf 56 578 Td (Residential Address: 42 Protea Avenue, Sandton, 2196) Tj ET',
      'BT /F2 12 Tf 56 540 Td (2. Settlement Disbursement) Tj ET',
      'BT /F1 11 Tf 56 518 Td (Approved Settlement Total: R 148,500.00 payable within 14 business days.) Tj ET',
      'BT /F1 11 Tf 56 500 Td (Beneficiary Account: ACC-62849103742 (First National Bank)) Tj ET',
      'BT /F1 11 Tf 56 482 Td (Backup Corporate Card on File: 4532-8910-4421-7789) Tj ET',
      'BT /F2 12 Tf 56 444 Td (3. Confidentiality & Redaction Notice) Tj ET',
      'BT /F1 10.5 Tf 56 422 Td (Prior to external disclosure, all personal identifiers, banking coordinates, and) Tj ET',
      'BT /F1 10.5 Tf 56 406 Td (the verification seal below must be permanently stripped using true redaction.) Tj ET',
      'BT /F1 10.5 Tf 56 390 Td (Try Blackout or Erase on both the text above and the official seal image below.) Tj ET',
      'q 88 0 0 88 56 276 cm /Im1 Do Q',
      '0.29 0.31 0.37 rg',
      'BT /F3 9.5 Tf 162 326 Td (VERIFICATION SEAL #4409) Tj ET',
      'BT /F1 9.5 Tf 162 310 Td (Signed by Counsel: legal.intake@example.co.za) Tj ET',
      'BT /F1 9.5 Tf 162 294 Td (Direct Line: +27 11 555 0148) Tj ET',
      '0.38 0.40 0.44 rg',
      'BT /F1 9 Tf 56 54 Td (Vellum Sample Document - Page 1 of 3) Tj ET'
    ].join('\n');
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, makeResources(true), p1Lines));

    // Page 2: Schedule of Disclosures & Editable Clauses
    const p2Lines = [
      '0.106 0.133 0.188 rg',
      'BT /F2 16 Tf 56 734 Td (Schedule A - Itemised Disbursement & Contacts) Tj ET',
      '0.90 0.89 0.86 RG 1 w 56 718 m 556 718 l S',
      '0.106 0.133 0.188 rg',
      'BT /F1 11 Tf 56 688 Td (Lead Auditor: Lerato Ndlovu (lerato.ndlovu@example.co.za)) Tj ET',
      'BT /F1 11 Tf 56 670 Td (Auditor Phone: +27 83 555 0172) Tj ET',
      'BT /F1 11 Tf 56 652 Td (Escrow Reference: REF-2026-99104-ESC) Tj ET',
      'BT /F1 11 Tf 56 634 Td (Tax Reference / SSN Equivalent: 9108120481082) Tj ET',
      'BT /F2 12 Tf 56 594 Td (Editable Draft Notes) Tj ET',
      'BT /F1 11 Tf 56 572 Td (Draft Status: PENDING FINAL COUNSEL REVIEW) Tj ET',
      'BT /F1 11 Tf 56 554 Td (Click this line with the Text tool to edit or replace existing PDF text in-place.) Tj ET',
      'BT /F1 11 Tf 56 536 Td (Tranche 1 Release: R 95,000.00 on 15 January 2027) Tj ET',
      'BT /F1 11 Tf 56 518 Td (Tranche 2 Release: R 53,500.00 on 01 February 2027) Tj ET',
      '0.38 0.40 0.44 rg',
      'BT /F1 9 Tf 56 54 Td (Vellum Sample Document - Page 2 of 3) Tj ET'
    ].join('\n');
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, makeResources(false), p2Lines));

    // Page 3: Internal Appendix (great for testing Page Management: rotate / reorder / delete)
    const p3Lines = [
      '0.106 0.133 0.188 rg',
      'BT /F2 16 Tf 56 734 Td (Appendix B - Internal Review Checklist) Tj ET',
      '0.90 0.89 0.86 RG 1 w 56 718 m 556 718 l S',
      '0.106 0.133 0.188 rg',
      'BT /F1 11 Tf 56 688 Td (1. Confirm all email addresses including thabo.mokoena@example.co.za are redacted.) Tj ET',
      'BT /F1 11 Tf 56 668 Td (2. Confirm account ACC-62849103742 and card 4532-8910-4421-7789 are stripped.) Tj ET',
      'BT /F1 11 Tf 56 648 Td (3. Scrub document metadata (Author, Creator, XMP packet) before sharing externally.) Tj ET',
      'BT /F1 11 Tf 56 628 Td (4. Remove this internal appendix page using the Pages panel prior to release.) Tj ET',
      '0.38 0.40 0.44 rg',
      'BT /F1 9 Tf 56 54 Td (Vellum Sample Document - Page 3 of 3) Tj ET'
    ].join('\n');
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, makeResources(false), p3Lines));

    // Populate metadata + XMP stream so users can immediately inspect and scrub them
    doc.setMetaData('info:Title', 'Confidential Settlement Agreement — Draft v4');
    doc.setMetaData('info:Author', 'A. van der Merwe (Internal Legal)');
    doc.setMetaData('info:Subject', 'Claimant Thabo Mokoena — Matter REF-2026-88412-ZA');
    doc.setMetaData('info:Keywords', 'confidential, settlement, internal-draft, PII');
    doc.setMetaData('info:Creator', 'Internal Case Management System 4.2');
    doc.setMetaData('info:Producer', 'Vellum Sample Generator');

    const xmpXml = [
      '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>',
      '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
      '  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
      '    <rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/">',
      '      <dc:creator><rdf:Seq><rdf:li>A. van der Merwe</rdf:li></rdf:Seq></dc:creator>',
      '      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">Confidential Settlement Agreement</rdf:li></rdf:Alt></dc:title>',
      '    </rdf:Description>',
      '  </rdf:RDF>',
      '</x:xmpmeta>',
      '<?xpacket end="w"?>'
    ].join('\n');
    const xmpDict = doc.newDictionary();
    xmpDict.put('Type', doc.newName('Metadata'));
    xmpDict.put('Subtype', doc.newName('XML'));
    const xmpRef = doc.addStream(xmpXml, xmpDict);
    doc.getTrailer().get('Root').put('Metadata', xmpRef);

    const bytes = new Uint8Array(doc.saveToBuffer('garbage=4,clean,compress').asUint8Array());
    const summary = this.loadBytes(bytes);
    return { summary, bytes, filename: 'Confidential-Settlement-Sample.pdf' };
  }

  getBytes(): Uint8Array {
    return new Uint8Array(this.currentBytes);
  }

  getSummary(): DocumentSummary {
    const doc = this.requireDoc();
    const pageCount = doc.countPages();
    const pages: PageInfo[] = [];
    for (let i = 0; i < pageCount; i++) {
      const page = doc.loadPage(i);
      const bounds = page.getBounds();
      const rotObj = page.getObject().getInheritable('Rotate');
      const rotation = rotObj && !rotObj.isNull() ? rotObj.asNumber() : 0;
      pages.push({
        index: i,
        width: Math.max(1, bounds[2] - bounds[0]),
        height: Math.max(1, bounds[3] - bounds[1]),
        rotation: ((rotation % 360) + 360) % 360,
        cropped: isCropped(page.getObject())
      });
    }
    return {
      pageCount,
      pages,
      metadata: this.inspectMetadata(),
      outline: this.readOutline(),
      ...this.readNotesAndFields(),
      byteLength: this.currentBytes.byteLength
    };
  }

  renderPagePng(pageIndex: number, scale: number): { png: Uint8Array; width: number; height: number } {
    const doc = this.requireDoc();
    const page = doc.loadPage(pageIndex);
    const matrix = this.mupdf.Matrix.scale(scale, scale);
    const pixmap = page.toPixmap(matrix, this.mupdf.ColorSpace.DeviceRGB, false, true);
    const png = new Uint8Array(pixmap.asPNG());
    return { png, width: pixmap.getWidth(), height: pixmap.getHeight() };
  }

  private readOutline(): OutlineEntry[] {
    const doc = this.requireDoc();
    const read = (items: NonNullable<ReturnType<typeof doc.loadOutline>>, depth: number): OutlineEntry[] =>
      depth > 12
        ? []
        : items.map((item) => ({
            title: item.title?.trim() || 'Untitled',
            target: item.uri ? this.placeOf(item.uri) : null,
            children: item.down ? read(item.down, depth + 1) : []
          }));
    try {
      return read(doc.loadOutline() ?? [], 0);
    } catch {
      return [];
    }
  }

  /** The place in this document a link leads to, or null if it leads elsewhere or nowhere. */
  private placeOf(link: string | MuPdfNamespace.Link): PagePlace | null {
    const doc = this.requireDoc();
    try {
      const { page, y } = doc.resolveLinkDestination(link);
      return page >= 0 && page < doc.countPages() ? { pageIndex: page, y: Number.isFinite(y) ? Math.max(0, y) : 0 } : null;
    } catch {
      return null;
    }
  }

  private readLinks(page: MuPdfNamespace.PDFPage): PageLink[] {
    return page.getLinks().flatMap((link): PageLink[] => {
      const rect = normalizeRect(link.getBounds() as PdfRect);
      if (link.isExternal()) {
        // Only addresses a reader would expect to follow: never a script, or a file on this computer.
        const uri = link.getURI();
        return /^(https?|mailto|tel):/i.test(uri) ? [{ rect, href: uri, target: null }] : [];
      }
      const target = this.placeOf(link);
      return target ? [{ rect, href: null, target }] : [];
    });
  }

  private readNotesAndFields(): { notes: PageNote[]; fields: FormField[] } {
    const doc = this.requireDoc();
    const notes: PageNote[] = [];
    const fields: FormField[] = [];
    for (let pageIndex = 0; pageIndex < doc.countPages(); pageIndex++) {
      const page = doc.loadPage(pageIndex);
      page.getAnnotations().forEach((annot, index) => {
        const type = annot.getType();
        if (['Link', 'Popup', 'Widget', 'Redact'].includes(type)) return;
        const rect = normalizeRect(annot.getBounds() as PdfRect);
        const color = annot.getColor();
        notes.push({
          pageIndex,
          index,
          type,
          rect,
          areas: annot.hasQuadPoints() ? annot.getQuadPoints().map(boundsOfQuad) : [rect],
          contents: annot.getContents(),
          colorHex: color.length === 1 || color.length === 3 ? rgbUnitToHex(color as number[]) : '#FFD54A'
        });
      });
      page.getWidgets().forEach((widget, index) => {
        const kind = widget.isText() ? 'text' : widget.isCheckbox() ? 'checkbox' : widget.isRadioButton() ? 'radio' : widget.isChoice() ? 'choice' : null;
        if (!kind || widget.isReadOnly()) return;
        const names = kind === 'choice' ? widget.getOptions() : [];
        const values = kind === 'choice' ? widget.getOptions(true) : [];
        const state = nameOf(widget.getObject().get('AS'));
        const label = widget.getLabel() || widget.getName();
        fields.push({
          pageIndex,
          index,
          name: widget.getName(),
          // The buttons of a set share its name, so each is told apart by what it stands for.
          label: kind === 'radio' ? `${label}: ${onState(widget.getObject())}` : label,
          kind,
          rect: normalizeRect(widget.getBounds() as PdfRect),
          value: widget.getValue(),
          checked: state !== '' && state !== 'Off',
          multiline: widget.isMultiline(),
          password: widget.isPassword(),
          maxLength: widget.getMaxLen(),
          options: names.map((name, i) => ({ label: name, value: values[i] ?? name }))
        });
      });
    }
    return { notes, fields };
  }

  // --- Filling in and marking up: written to the file at once, as standard fields and annotations ---

  fillField(pageIndex: number, index: number, name: string, value: string | boolean): EngineState {
    return this.edit((doc) => {
      const widget = doc.loadPage(pageIndex).getWidgets()[index];
      if (!widget || widget.getName() !== name) throw new Error('That field has changed. Try again.');
      const set = (w: MuPdfNamespace.PDFWidget) => {
        if (w.isText()) {
          const max = w.getMaxLen();
          w.setTextValue(max > 0 ? String(value).slice(0, max) : String(value));
        } else if (w.isChoice()) {
          w.setChoiceValue(String(value));
          const label = w.getOptions()[w.getOptions(true).indexOf(String(value))];
          if (w.getFieldType() !== 'combobox' || !label || label === value) return;
          // It is drawn as the choice reads, and kept as the code that stands for it.
          const owner = fieldWith(w.getObject(), 'V');
          const code = owner.get('V');
          w.setChoiceValue(label);
          w.update();
          owner.put('V', code);
        }
      };
      if (typeof value === 'boolean') {
        const state = nameOf(widget.getObject().get('AS'));
        if ((state !== '' && state !== 'Off') !== value) widget.toggle();
      } else {
        set(widget);
      }
      // One field can stand on several pages, and some programs make several fields by one name: all show the same.
      for (let p = 0; p < doc.countPages(); p++) {
        const page = doc.loadPage(p);
        const twins = page.getWidgets().filter((w) => w.getName() === name);
        if (twins.length === 0) continue;
        if (typeof value === 'string') twins.filter((w) => w.getValue() !== widget.getValue()).forEach(set);
        page.update();
      }
      // The copy of the form that some programs keep in a second format would still show the old values.
      const form = entry(doc.getTrailer(), 'Root', 'AcroForm');
      if (form.isDictionary()) form.delete('XFA');
    });
  }

  /** Highlights, underlines or strikes out words: one annotation on each page they are on. */
  /** Marks up words, with a comment on them if given one. Over several pages, the comment goes with the first. */
  addMarkup(kind: MarkupKind, spans: TextSpan[], colorHex: string, contents = ''): EngineState {
    return this.edit((doc) => {
      let comment = contents;
      for (const pageIndex of new Set(spans.map((s) => s.pageIndex))) {
        const page = doc.loadPage(pageIndex);
        const { lines } = this.walkPageStructure(page, pageIndex);
        const quads = spans
          .filter((s) => s.pageIndex === pageIndex && lines[s.line])
          .flatMap((s) => {
            const line = lines[s.line];
            const letters = line.chars.slice(s.start, s.end);
            while (letters.length > 0 && !letters[0].ch.trim()) letters.shift();
            while (letters.length > 0 && !letters[letters.length - 1].ch.trim()) letters.pop();
            return letters.length > 0 ? [quadOf(unionRects(letters.map((c) => c.rect)), runOf(line).angle)] : [];
          });
        if (quads.length === 0) continue;
        const annot = page.createAnnotation(kind);
        annot.setQuadPoints(quads);
        annot.setColor(hexToRgbUnit(colorHex));
        if (comment) annot.setContents(comment);
        comment = '';
        annot.update();
      }
    });
  }

  addComment(pageIndex: number, at: [number, number], contents: string, colorHex: string): EngineState {
    return this.edit((doc) => {
      const page = doc.loadPage(pageIndex);
      const [, , width, height] = page.getBounds();
      const x = Math.max(0, Math.min(width - NOTE_SIZE, at[0]));
      const y = Math.max(0, Math.min(height - NOTE_SIZE, at[1]));
      const annot = page.createAnnotation('Text');
      annot.setRect([x, y, x + NOTE_SIZE, y + NOTE_SIZE]);
      annot.setIcon('Comment');
      annot.setColor(hexToRgbUnit(colorHex));
      annot.setContents(contents);
      annot.update();
    });
  }

  /** Changes a note's words or colour, or, given nothing to change, deletes it. */
  changeNote(note: Pick<PageNote, 'pageIndex' | 'index' | 'type'>, change: { contents?: string; colorHex?: string } | null): EngineState {
    return this.edit((doc) => {
      const page = doc.loadPage(note.pageIndex);
      const annot = page.getAnnotations()[note.index];
      if (!annot || annot.getType() !== note.type) throw new Error('That note has changed. Try again.');
      if (!change) {
        page.deleteAnnotation(annot);
        return;
      }
      if (change.contents !== undefined) {
        annot.setContents(change.contents);
        // A formatted copy of the old words.
        annot.getObject().delete('RC');
      }
      if (change.colorHex !== undefined) annot.setColor(hexToRgbUnit(change.colorHex));
      annot.update();
    });
  }

  private edit(change: (doc: MuPdfNamespace.PDFDocument) => void): EngineState {
    return this.atomically(() => {
      const doc = this.requireDoc();
      change(doc);
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  /** The pages that are pictures, as scans are, with next to no text to search or select. */
  findPictures(from: number, to: number): number[] {
    const doc = this.requireDoc();
    const found: number[] = [];
    for (let p = from; p < Math.min(to, doc.countPages()); p++) {
      const { lines, images } = this.getPageStructure(p);
      if (lines.reduce((sum, l) => sum + l.text.replace(/\s/g, '').length, 0) >= 40) continue;
      const [x0, y0, x1, y1] = doc.loadPage(p).getBounds();
      const area = ([a, b, c, d]: PdfRect) => Math.max(0, c - a) * Math.max(0, d - b);
      if (images.reduce((sum, i) => sum + area(i.rect), 0) >= 0.4 * (x1 - x0) * (y1 - y0)) found.push(p);
    }
    return found;
  }

  /** The pages whose text lies sideways or upside down, such as a wide table on an upright sheet. */
  findTurned(from: number, to: number): PageTurn[] {
    const found: PageTurn[] = [];
    for (let p = from; p < Math.min(to, this.requireDoc().countPages()); p++) {
      const letters = new Map<number, number>();
      let all = 0;
      for (const { text, angle } of this.getPageStructure(p).lines) {
        // Only scripts that run left to right: others say nothing about which way up the page is.
        const count = text.match(/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]/gu)?.length ?? 0;
        if (count < 2) continue;
        const quarter = ((Math.round(angle / 90) % 4) + 4) % 4;
        all += count;
        letters.set(quarter, (letters.get(quarter) ?? 0) + count);
      }
      if (all < 40) continue;
      for (const [quarter, by] of [[1, -90], [2, 180], [3, 90]] as const) {
        // A page number or heading may stand the other way.
        if ((letters.get(quarter) ?? 0) >= 0.8 * all) found.push({ pageIndex: p, by });
      }
    }
    return found;
  }

  turnPages(turns: PageTurn[]): EngineState {
    return this.edit((doc) => {
      for (const { pageIndex, by } of turns) {
        const page = doc.loadPage(pageIndex).getObject();
        const now = page.getInheritable('Rotate');
        const turned = (now && !now.isNull() ? now.asNumber() : 0) + by;
        page.put('Rotate', doc.newInteger(((turned % 360) + 360) % 360));
      }
    });
  }

  /**
   * Puts words read from pictures of text into the pages, unseen and each letter over its own picture, so that they can
   * be searched, copied and redacted like any others. Pages that were read turned are turned first.
   */
  addScanText(pages: { pageIndex: number; lines: ScanLine[] }[], turns: PageTurn[] = []): EngineState {
    return this.atomically(() => {
      if (turns.length > 0) this.turnPages(turns);
      return this.writeScanText(pages);
    });
  }

  private writeScanText(pages: { pageIndex: number; lines: ScanLine[] }[]): EngineState {
    return this.edit((doc) => {
      const font = new this.mupdf.Font('Helvetica');
      const of = new Map<string, number>();
      for (const page of pages) {
        for (const { ch } of page.lines.flatMap((l) => l.words.flatMap((w) => w.letters))) {
          if (ch.trim() && !of.has(ch)) of.set(ch, font.encodeCharacter(ch.codePointAt(0)!));
        }
      }
      of.forEach((glyph, ch) => {
        if (glyph <= 0) of.delete(ch);
      });
      of.set(' ', font.encodeCharacter(32));
      const glyphs = { font, of };
      const embedded = embed(doc, glyphs);
      for (const { pageIndex, lines } of pages) {
        const ops = lines.map((line) => scanLineOps(line, glyphs));
        addContent(this.mupdf, doc, pageIndex, ops, { VellumScan: embedded }, {});
      }
    });
  }

  /** The letters of a text that the font used in this part of the page does not have. All of them if it cannot be reused. */
  missingLetters(pageIndex: number, area: PdfRect, text: string): string {
    const glyphs = this.fontIn(this.requireDoc().loadPage(pageIndex), normalizeRect(area));
    const letters = [...new Set(text)].filter((ch) => ch.trim());
    return letters.filter((ch) => !glyphs?.of.has(ch)).join('');
  }

  /**
   * The font most of an area's letters are set in, with the glyph of every letter it is seen to draw on the page.
   * PDFs carry only the letters they use, usually without a list of which is which, so that is learnt from the page.
   */
  private fontIn(page: MuPdfNamespace.PDFPage, area: PdfRect): FontGlyphs | null {
    const fonts = new Map<number, FontGlyphs & { inArea: number }>();
    const device = new this.mupdf.Device({
      fillText: (text, ctm) =>
        text.walk({
          showGlyph: (font, trm, glyph, unicode) => {
            const key = font.pointer as unknown as number;
            const found = fonts.get(key) ?? { font, of: new Map<string, number>(), inArea: 0 };
            fonts.set(key, found);
            if (glyph < 0 || unicode <= 32) return;
            found.of.set(String.fromCodePoint(unicode), glyph);
            const [x, y] = [trm[4] * ctm[0] + trm[5] * ctm[2] + ctm[4], trm[4] * ctm[1] + trm[5] * ctm[3] + ctm[5]];
            if (x >= area[0] && x <= area[2] && y >= area[1] && y <= area[3]) found.inArea++;
          }
        })
    });
    page.runPageContents(device, this.mupdf.Matrix.identity);
    device.close();
    const best = [...fonts.values()].sort((a, b) => b.inArea - a.inArea)[0];
    return best && best.inArea > 0 && this.canEmbed(best.font) ? best : null;
  }

  /** Whether an area's words are unseen ones, laid over a picture of them. */
  private isUnseen(pageIndex: number, area: PdfRect): boolean {
    let unseen = false;
    const device = new this.mupdf.Device({
      ignoreText: (text, ctm) =>
        text.walk({
          showGlyph: (_font, trm) => {
            const [x, y] = [trm[4] * ctm[0] + trm[5] * ctm[2] + ctm[4], trm[4] * ctm[1] + trm[5] * ctm[3] + ctm[5]];
            unseen ||= x >= area[0] && x <= area[2] && y >= area[1] && y <= area[3];
          }
        })
    });
    this.requireDoc().loadPage(pageIndex).runPageContents(device, this.mupdf.Matrix.identity);
    device.close();
    return unseen;
  }

  /** Whether a font can be put back in a file to be used by glyph number: TrueType and CFF can, older kinds cannot. */
  private canEmbed(font: MuPdfNamespace.Font): boolean {
    try {
      const about = new this.mupdf.PDFDocument().addFont(font).get('DescendantFonts').get(0).get('FontDescriptor');
      return !about.get('FontFile2').isNull() || !about.get('FontFile3').isNull();
    } catch {
      return false;
    }
  }

  getPageStructure(pageIndex: number): PageStructure {
    const doc = this.requireDoc();
    const page = doc.loadPage(pageIndex);
    const { lines, images } = this.walkPageStructure(page, pageIndex);
    return {
      pageIndex,
      lines: lines.map((line, idx) => ({
        id: `p${pageIndex}-l${idx}`,
        pageIndex,
        text: line.text,
        rect: line.rect,
        fontSize: line.fontSize,
        fontName: line.fontName,
        colorHex: line.colorHex,
        ...runOf(line)
      })),
      images,
      links: this.readLinks(page)
    };
  }

  extractPageText(pageIndex: number): string {
    const doc = this.requireDoc();
    const page = doc.loadPage(pageIndex);
    return page.toStructuredText('preserve-whitespace').asText();
  }

  /**
   * Full-document Search (plain text or regex) returning exact bounding rectangles
   * reconstructed from MuPDF StructuredText character quads.
   */
  searchDocument(
    query: string,
    options: { regex: boolean; caseSensitive: boolean },
    fromPage = 0,
    toPage = Infinity
  ): SearchMatch[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const doc = this.requireDoc();
    const matches: SearchMatch[] = [];

    let re: RegExp;
    try {
      const flags = options.caseSensitive ? 'g' : 'gi';
      // In a plain search, any run of white space matches any other (a phrase may be spaced out, or wrap).
      const source = options.regex ? normaliseText(trimmed) : escapeRegExp(normaliseText(trimmed)).replace(/\s+/g, '\\s+');
      re = new RegExp(source, flags);
    } catch (err) {
      throw new Error(`Invalid search pattern: ${(err as Error).message}`);
    }
    const mayWrap = !options.regex && /\s/.test(trimmed);

    const end = Math.min(toPage, doc.countPages());

    for (let pageIndex = fromPage; pageIndex < end; pageIndex++) {
      let matchCounter = 0;
      const page = doc.loadPage(pageIndex);
      const { lines } = this.walkPageStructure(page, pageIndex);
      const texts = lines.map((line) => normaliseText(line.text));

      const push = (lineIndex: number, start: number, end: number) => {
        const match = matchOf(lines[lineIndex], pageIndex, start, end, `m-${pageIndex}-${matchCounter}`);
        if (!match) return;
        matchCounter++;
        matches.push(match);
      };

      lines.forEach((_line, i) => {
        for (const m of texts[i].matchAll(re)) {
          if (m[0].length > 0) push(i, m.index, m.index + m[0].length);
        }
        // A phrase that wraps onto the next line: one match for its part on each line.
        if (!mayWrap || i + 1 >= lines.length) return;
        const head = texts[i].trimEnd();
        const next = texts[i + 1];
        const indent = next.length - next.trimStart().length;
        for (const m of `${head} ${next.trimStart()}`.matchAll(re)) {
          const end = m.index + m[0].length;
          if (m.index >= head.length || end <= head.length + 1) continue;
          push(i, m.index, head.length);
          push(i + 1, indent, indent + end - head.length - 1);
        }
      });
    }

    return matches;
  }

  /** Where the words selected are: one match for each line, as if they had been searched for. */
  locateSpans(spans: TextSpan[]): SearchMatch[] {
    const doc = this.requireDoc();
    return [...new Set(spans.map((s) => s.pageIndex))].flatMap((pageIndex) => {
      const { lines } = this.walkPageStructure(doc.loadPage(pageIndex), pageIndex);
      return spans
        .filter((s) => s.pageIndex === pageIndex && lines[s.line])
        .flatMap((s) => matchOf(lines[s.line], pageIndex, s.start, s.end, `s-${pageIndex}-${s.line}`) ?? []);
    });
  }

  /**
   * Burns staged Blackout and Erase marks and text edits into the PDF, in two steps:
   *
   * 1. Strip: everything under the marks is removed and the file is saved, reopened
   *    and checked, before anything is drawn. The check therefore covers labelled
   *    boxes too, whose own words would otherwise hide what was left beneath them.
   * 2. Draw: boxes, labels and new text go on top and are baked into the pages.
   */
  applyEditsAndRedactions(
    redactions: RedactionMark[],
    textEdits: TextEditItem[],
    sanitize?: SanitizeOptions,
    signatures: SignatureItem[] = []
  ): { summary: DocumentSummary; bytes: Uint8Array; verification: VerificationReport } {
    return this.atomically(() => {
      const pageCount = this.requireDoc().countPages();
      const onPage = (item: { pageIndex: number }) => item.pageIndex >= 0 && item.pageIndex < pageCount;
      const marks = redactions.filter(onPage);
      const edits = textEdits.filter(onPage).map((e) => this.onOldLine(e));
      const signed = signatures.filter(onPage);
      const terms = new Set(marks.flatMap((m) => (m.matchedText?.trim() ? [m.matchedText.trim()] : [])));

      // Words read from a scan are unseen: changing them means taking out their picture.
      const scanned = edits.filter((e) => e.kind === 'replace' && e.originalRect && this.isUnseen(e.pageIndex, normalizeRect(e.originalRect)));
      this.stripContent(this.requireDoc(), marks, edits, terms, scanned);
      if (sanitize) this.applySanitizationInPlace(this.requireDoc(), sanitize);
      this.commitAndReload(this.requireDoc());
      const leaks = this.findLeaks(marks);

      // Opened afresh, as the check above left pages loaded with their comments.
      this.drawOverlays(this.mupdf.Document.openDocument(this.currentBytes, 'application/pdf').asPDF()!, marks, edits.filter((e) => e.text.trim()), signed);
      const bytes = this.commitAndReload(this.requireDoc());
      const verification = this.report(marks, terms, leaks, sanitize);
      return { summary: this.getSummary(), bytes, verification };
    });
  }

  /** Sets a replacement on the line its old words stood on, and in their font if it can be. */
  private onOldLine(edit: TextEditItem): PlacedEdit {
    if (edit.kind !== 'replace' || !edit.originalRect) return edit;
    const area = normalizeRect(edit.originalRect);
    const page = this.requireDoc().loadPage(edit.pageIndex);
    const { lines } = this.walkPageStructure(page, edit.pageIndex);
    const inArea = (c: CharEntry) => c.ch.trim().length > 0 && rectCenterInside(c.rect, area);
    const old = lines.flatMap((l) => l.chars).filter(inArea);
    const line = lines.find((l) => l.chars.some(inArea));
    if (!line) return edit;
    const [dx, dy] = edit.shift ?? [0, 0];
    const x = old[0].origin[0] + dx;
    const y = old[0].origin[1] + dy;
    const { angle } = runOf(line);
    const setting = edit.original ? this.settingFor(edit, line.fontName, this.fontIn(page, area), [x, y], angle, page.getBounds()[2]) : undefined;
    // Otherwise it goes in a level box, which words set at an angle have no one line to stand on.
    if (setting || old.some((c) => Math.abs(c.origin[1] - old[0].origin[1]) > 1)) return { ...edit, setting };
    // MuPDF sets the first line of a text box 0.8 of the size below its top, in all three fonts.
    const top = y - edit.fontSize * 0.8;
    const rect = normalizeRect(edit.rect);
    return { ...edit, rect: [x, top, x + rect[2] - rect[0], top + rect[3] - rect[1]] };
  }

  /** How to set an edit's words letter by letter: in the document's own font, else in a look-alike of its weight and slope. */
  private settingFor(
    edit: TextEditItem,
    fontName: string,
    own: FontGlyphs | null,
    origin: [number, number],
    angle: number,
    pageWidth: number
  ): Setting | undefined {
    const letters = [...new Set(edit.text)].filter((ch) => ch.trim());
    const alike = new this.mupdf.Font(lookAlike(edit.font, fontName));
    const alikeGlyphs = new Map(letters.map((ch) => [ch, alike.encodeCharacter(ch.codePointAt(0)!)] as const).filter(([, g]) => g > 0));
    for (const glyphs of [own, { font: alike, of: alikeGlyphs }]) {
      if (!glyphs || letters.some((ch) => !glyphs.of.has(ch))) continue;
      const longest = Math.max(...edit.text.split('\n').map((l) => widthOf(glyphs, l))) * edit.fontSize;
      // Too long for the page: a box, which wraps, is better than words that run off it.
      if (angle === 0 && origin[0] + longest > pageWidth) return undefined;
      return { glyphs, origin, angle };
    }
    return undefined;
  }

  /** Removes what is under every mark, and the old words of replaced lines. Adds the words it removed to `terms`. */
  private stripContent(doc: MuPdfNamespace.PDFDocument, marks: RedactionMark[], edits: TextEditItem[], terms: Set<string>, scanned: TextEditItem[]): void {
    const P = this.mupdf.PDFPage;
    const touched = new Set<number>();

    for (let p = 0; p < doc.countPages(); p++) {
      const pageMarks = marks.filter((m) => m.pageIndex === p);
      const replaced = edits.filter((e) => e.pageIndex === p && e.kind === 'replace' && e.originalRect);
      if (pageMarks.length === 0 && replaced.length === 0) continue;
      touched.add(p);

      const page = doc.loadPage(p);
      const { lines } = this.walkPageStructure(page, p);
      const redact = (rects: PdfRect[], image: number, lineArt: number, text: number) => {
        if (rects.length === 0) return;
        for (const rect of rects) {
          const annot = page.createAnnotation('Redact');
          annot.setRect(normalizeRect(rect));
          annot.update();
        }
        page.applyRedactions(false, image, lineArt, text);
      };

      // Drawn regions: remember their words, to look for them in the file's hidden data afterwards.
      const drawn = pageMarks.filter((m) => !m.textRects?.length);
      for (const m of drawn) {
        const rect = normalizeRect(m.rect);
        for (const line of lines) {
          const words = line.chars.filter((c) => rectCenterInside(c.rect, rect)).map((c) => c.ch).join('').trim();
          if (words.length >= 4) terms.add(words);
        }
      }

      // Comments, links and form fields under a mark hold text of their own, which MuPDF's redaction leaves in the file.
      if (pageMarks.length > 0) this.removeAnnotationsUnder(doc, page, pageMarks);

      // A replaced line loses its letters only: a picture or a coloured panel behind it stays.
      const oldLetters = replaced.flatMap((e) => {
        const area = normalizeRect(e.originalRect!);
        return glyphCores(lines.flatMap((l) => l.chars).filter((c) => c.ch.trim().length > 0 && rectCenterInside(c.rect, area)));
      });
      redact(
        scanned.filter((e) => e.pageIndex === p).map((e) => e.originalRect!),
        P.REDACT_IMAGE_PIXELS,
        P.REDACT_LINE_ART_NONE,
        P.REDACT_TEXT_NONE
      );
      redact(oldLetters, P.REDACT_IMAGE_NONE, P.REDACT_LINE_ART_NONE, P.REDACT_TEXT_REMOVE);

      // A match found by search knows its letters. Removing by those, rather than by the whole box, keeps the
      // neighbouring letters and the lines above and below, whose boxes overlap it when lines are set close.
      const found = pageMarks.filter((m) => m.textRects?.length);
      redact(found.map((m) => m.rect), P.REDACT_IMAGE_PIXELS, P.REDACT_LINE_ART_REMOVE_IF_TOUCHED, P.REDACT_TEXT_NONE);
      redact(found.flatMap((m) => m.textRects!), P.REDACT_IMAGE_NONE, P.REDACT_LINE_ART_NONE, P.REDACT_TEXT_REMOVE);

      // A drawn region loses everything it touches.
      redact(drawn.map((m) => m.rect), P.REDACT_IMAGE_PIXELS, P.REDACT_LINE_ART_REMOVE_IF_TOUCHED, P.REDACT_TEXT_REMOVE);
    }

    if (touched.size > 0) purgeAlternateText(doc, touched);
  }

  private removeAnnotationsUnder(doc: MuPdfNamespace.PDFDocument, page: MuPdfNamespace.PDFPage, marks: RedactionMark[]): void {
    const areas = marks.map((m) => normalizeRect(m.rect));
    const hit = (b: PdfRect) => areas.some((r) => rectsOverlap(normalizeRect(b), r));
    for (const annot of page.getAnnotations()) {
      if (hit(annot.getBounds() as PdfRect)) page.deleteAnnotation(annot);
    }
    const fields = page.getWidgets().filter((w) => hit(w.getBounds() as PdfRect)).map((w) => w.getObject());
    if (fields.length > 0) removeWidgets(doc, page.getObject(), fields);
  }

  /** Draws the boxes, their labels and the new text, and bakes them into the pages. */
  private drawOverlays(doc: MuPdfNamespace.PDFDocument, marks: RedactionMark[], edits: PlacedEdit[], signatures: SignatureItem[]): void {
    this.doc = doc;
    const boxes = marks.filter((m) => m.mode === 'blackout');
    const texts = edits.filter((e) => e.text.trim() && !e.setting);
    const set = edits.filter((e) => e.text.trim() && e.setting);
    fixFieldsUnder(doc, [...set, ...texts, ...signatures]);
    for (const pageIndex of new Set([...set, ...signatures].map((x) => x.pageIndex))) {
      drawOnPage(
        this.mupdf,
        doc,
        pageIndex,
        set.filter((e) => e.pageIndex === pageIndex),
        signatures.filter((s) => s.pageIndex === pageIndex)
      );
    }
    if (boxes.length === 0 && texts.length === 0) return;

    // bake() flattens every annotation in the file, so the document's own comments are set aside meanwhile.
    const pageObjects = Array.from({ length: doc.countPages() }, (_, i) => doc.findPage(i));
    const setAside = pageObjects.map((obj) => {
      const annots = obj.get('Annots');
      if (annots.isNull()) return null;
      obj.delete('Annots');
      return annots;
    });

    // The font the labels are set in, to fit each label inside its box.
    const labelFont = new this.mupdf.Font('Helvetica');
    for (let p = 0; p < pageObjects.length; p++) {
      const pageBoxes = boxes.filter((b) => b.pageIndex === p);
      const pageTexts = texts.filter((t) => t.pageIndex === p);
      if (pageBoxes.length === 0 && pageTexts.length === 0) continue;
      const page = doc.loadPage(p);
      const bounds = page.getBounds();

      for (const box of pageBoxes) {
        const rect = normalizeRect(box.rect);
        const label = box.label.trim();
        const width = label ? measure(labelFont, label) : 0;
        const size = label ? Math.min(11, (rect[3] - rect[1]) * 0.58, (rect[2] - rect[0] - 4) / width) : 0;
        const ft = page.createAnnotation('FreeText');
        ft.setRect(rect);
        ft.setColor(hexToRgbUnit(box.colorHex));
        ft.setBorderWidth(0);
        ft.setDefaultAppearance('Helv', Math.max(3, size), [1, 1, 1]);
        ft.setQuadding(1);
        // A label too small to read is left off rather than cut short.
        ft.setContents(size >= 3 ? label : ' ');
        ft.update();
      }

      for (const edit of pageTexts) {
        const font = new this.mupdf.Font(BASE_FONTS[edit.font]);
        const ft = page.createAnnotation('FreeText');
        ft.setRect(fitTextBox(edit, font, bounds[2] - bounds[0], bounds[3] - bounds[1]));
        ft.setContents(edit.text);
        ft.setDefaultAppearance(edit.font, edit.fontSize, hexToRgbUnit(edit.colorHex));
        ft.setBorderWidth(0);
        ft.update();
      }
    }

    doc.bake(true, false);
    setAside.forEach((annots, i) => {
      if (annots) pageObjects[i].put('Annots', annots);
    });
  }

  /**
   * Page management operations
   */
  reorderPages(newOrder: number[]): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    return this.atomically(() => {
      if (newOrder.length === 0) {
        throw new Error('A PDF document must keep at least one page.');
      }
      doc.rearrangePages(newOrder);
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  deletePages(pageIndices: number[]): EngineState {
    const doc = this.requireDoc();
    return this.atomically(() => {
      const going = [...new Set(pageIndices)].filter((p) => p >= 0 && p < doc.countPages()).sort((a, b) => b - a);
      if (doc.countPages() <= going.length) {
        throw new Error('A PDF must keep at least one page.');
      }
      purgeAlternateText(doc, new Set(going));
      const removedPages = going.map((p) => doc.findPage(p));
      // What was filled in on a page is kept by the form, not the page.
      leaveForm(doc, going);
      going.forEach((p) => doc.deletePage(p));
      // Bookmarks or accessibility tags can still point at the page, which would keep all of it in the file.
      const kept = new Set(Array.from({ length: doc.countPages() }, (_, i) => doc.findPage(i).asIndirect()));
      for (const removed of removedPages) {
        if (kept.has(removed.asIndirect())) continue;
        for (const key of ['Contents', 'Resources', 'Annots', 'Thumb', 'Metadata', 'PieceInfo', 'AA', 'B', 'AF']) removed.delete(key);
      }
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  duplicatePage(pageIndex: number): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    return this.atomically(() => {
      // Copied from a second reading of the file: listing a page twice would leave both places sharing one page,
      // so that turning or redacting either changed the other.
      const source = this.mupdf.Document.openDocument(this.commitAndReload(doc), 'application/pdf').asPDF()!;
      const target = this.requireDoc();
      copyPages(target, source, [pageIndex], pageIndex + 1);
      const bytes = this.commitAndReload(target);
      return { summary: this.getSummary(), bytes };
    });
  }

  insertBlankPage(afterIndex: number): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    return this.atomically(() => {
      const refIndex = Math.max(0, Math.min(afterIndex, doc.countPages() - 1));
      const bounds = doc.loadPage(refIndex).getBounds();
      const width = Math.max(100, bounds[2] - bounds[0]);
      const height = Math.max(100, bounds[3] - bounds[1]);
      const blankObj = doc.addPage([0, 0, width, height], 0, doc.newDictionary(), '');
      doc.insertPage(afterIndex + 1, blankObj);
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  /** Starts a document from several files, or from pictures. The one open now is let go only if that works. */
  combineFiles(files: SourceFile[]): EngineState {
    const [first, ...rest] = files;
    // The first PDF is carried on with, bookmarks and all. Others give only their pages.
    const doc = first?.kind === 'pdf' ? this.openSource(first) : new this.mupdf.PDFDocument();
    this.addSources(doc, first?.kind === 'pdf' ? rest : files);
    const bytes = this.commitAndReload(doc);
    return { summary: this.getSummary(), bytes };
  }

  /** Adds the pages of other PDFs, and pictures as pages of their own, at the end. */
  addFiles(files: SourceFile[]): EngineState & { addedPages: number } {
    const doc = this.requireDoc();
    return this.atomically(() => {
      const before = doc.countPages();
      this.addSources(doc, files);
      const bytes = this.commitAndReload(doc);
      const summary = this.getSummary();
      return { summary, bytes, addedPages: summary.pageCount - before };
    });
  }

  private openSource({ name, bytes }: SourceFile): MuPdfNamespace.PDFDocument {
    let source: MuPdfNamespace.PDFDocument | null;
    try {
      source = this.mupdf.Document.openDocument(new Uint8Array(bytes), 'application/pdf').asPDF();
    } catch {
      source = null;
    }
    if (!source) throw new Error(`${name} could not be read as a PDF.`);
    if (source.needsPassword()) throw new Error(`${name} needs a password. Open it alone, export a copy without the password, then add that.`);
    return source;
  }

  private addSources(doc: MuPdfNamespace.PDFDocument, files: SourceFile[]): void {
    for (const file of files) {
      if (file.kind === 'picture') {
        this.addPicture(doc, file);
        continue;
      }
      const source = this.openSource(file);
      copyPages(doc, source, Array.from({ length: source.countPages() }, (_, i) => i));
    }
  }

  /** A page of the picture's own shape: as large as it would be on a screen, but no longer than A4. */
  private addPicture(doc: MuPdfNamespace.PDFDocument, { name, bytes }: SourceFile): void {
    try {
      const { bytes: plain, orientation } = isJpeg(bytes) ? plainJpeg(bytes) : { bytes, orientation: 1 };
      const image = new this.mupdf.Image(plain);
      const [w, h] = orientation > 4 ? [image.getHeight(), image.getWidth()] : [image.getWidth(), image.getHeight()];
      const scale = Math.min(0.75, 842 / Math.max(w, h));
      const [width, height] = [w * scale, h * scale];
      const pictures = doc.newDictionary();
      pictures.put('Picture', doc.addImage(image));
      const resources = doc.newDictionary();
      resources.put('XObject', pictures);
      const matrix = uprightMatrix(orientation, width, height).map((v) => v.toFixed(3)).join(' ');
      doc.insertPage(-1, doc.addPage([0, 0, width, height], 0, resources, `q ${matrix} cm /Picture Do Q`));
    } catch {
      throw new Error(`${name} could not be read as a picture.`);
    }
  }

  /**
   * Cuts pages to a box, given as it lies on the page as shown. What is outside is only hidden, as with any cropped PDF,
   * or taken out of the file.
   */
  cropPages(pageIndices: number[], box: PdfRect, remove: boolean): EngineState {
    const P = this.mupdf.PDFPage;
    const keep = normalizeRect(box);
    return this.atomically(() => {
      if (remove) {
        const doc = this.requireDoc();
        for (const index of pageIndices) {
          const page = doc.loadPage(index) as MuPdfNamespace.PDFPage;
          const outside = (b: PdfRect) => !rectsOverlap(normalizeRect(b), keep);
          for (const annot of page.getAnnotations()) if (outside(annot.getBounds() as PdfRect)) page.deleteAnnotation(annot);
          for (const link of page.getLinks()) if (outside(link.getBounds() as PdfRect)) page.deleteLink(link);
          const fields = page.getWidgets().filter((w) => outside(w.getBounds() as PdfRect)).map((w) => w.getObject());
          if (fields.length > 0) removeWidgets(doc, page.getObject(), fields);
          stripOutside(P, page, keep);
        }
        purgeAlternateText(doc, new Set(pageIndices));
        this.commitAndReload(doc);
      }
      const doc = this.requireDoc();
      for (const index of pageIndices) {
        const page = doc.loadPage(index) as MuPdfNamespace.PDFPage;
        if (remove && lettersOutside(page, keep)) throw new Error(`Some words outside the box on page ${index + 1} could not be removed, so nothing was changed.`);
        page.setPageBox('CropBox', keep);
        if (remove) settleEdge(page.getObject());
      }
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  /** Shows all there is of pages that were cropped. */
  uncropPages(pageIndices: number[]): EngineState {
    const doc = this.requireDoc();
    return this.atomically(() => {
      for (const index of pageIndices) showWhole(doc.findPage(index));
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  addField(pageIndex: number, kind: NewFieldKind, rect: PdfRect): EngineState {
    return this.edit((doc) => addField(this.mupdf, doc, pageIndex, kind, normalizeRect(rect)));
  }

  changeField(pageIndex: number, index: number, name: string, change: FieldChange): EngineState {
    return this.edit((doc) => changeField(this.mupdf, doc, pageIndex, index, name, change));
  }

  deleteField(pageIndex: number, index: number, name: string): EngineState {
    return this.edit((doc) => deleteField(doc, pageIndex, index, name));
  }

  editOutline(edit: OutlineEdit): EngineState {
    const doc = this.requireDoc();
    return this.atomically(() => {
      editOutline(doc, edit);
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  /** A copy to hand over: with form answers and mark-up fixed into the pages, or a password to open it, or both. */
  protectedCopy({ flatten, password }: { flatten: boolean; password: string }): Uint8Array {
    const doc = this.mupdf.Document.openDocument(new Uint8Array(this.getBytes()), 'application/pdf').asPDF()!;
    if (flatten) {
      for (let i = 0; i < doc.countPages(); i++) {
        const page = doc.loadPage(i) as MuPdfNamespace.PDFPage;
        // The marker of a note that can no longer be opened says nothing.
        for (const annot of page.getAnnotations()) if (['Text', 'Popup', 'FileAttachment'].includes(annot.getType())) page.deleteAnnotation(annot);
      }
      this.applySanitizationInPlace(doc, { ...NO_SCRUBBING, scrubFormFields: true });
      doc.bake(true, false);
    }
    let options = 'garbage=4,clean,compress';
    if (password) {
      // MuPDF takes its options as one line of text, divided by commas.
      if (password.includes(',')) throw new Error('A password cannot have a comma in it here. Choose another.');
      if (new TextEncoder().encode(password).length > 127) throw new Error('That password is too long.');
      options += `,encrypt=aes-256,user-password=${password},owner-password=${password}`;
    }
    const bytes = new Uint8Array(doc.saveToBuffer(options).asUint8Array());
    const copy = this.mupdf.Document.openDocument(new Uint8Array(bytes), 'application/pdf');
    if (copy.needsPassword() !== !!password || (password && copy.authenticatePassword(password) === 0) || copy.countPages() !== doc.countPages()) {
      throw new Error('The copy did not open as it should, so it was not downloaded.');
    }
    return bytes;
  }

  /** A smaller version of a PDF, which need not be the one that is open. */
  compress(bytes: Uint8Array, level: SmallerLevel, progress?: (done: number, of: number) => void): Uint8Array {
    return compressed(this.mupdf, bytes, level, progress);
  }

  /** A page as a picture to keep, drawn at so many dots to the inch. */
  renderPicture(pageIndex: number, dpi: number, format: PictureFormat): Uint8Array {
    const page = this.requireDoc().loadPage(pageIndex);
    const [x0, y0, x1, y1] = page.getBounds();
    // A poster would otherwise take more memory than there is.
    const scale = Math.min(dpi / 72, Math.sqrt(MAX_PICTURE / ((x1 - x0) * (y1 - y0))));
    const pixmap = page.toPixmap(this.mupdf.Matrix.scale(scale, scale), this.mupdf.ColorSpace.DeviceRGB, false, true);
    pixmap.setResolution(Math.round(scale * 72), Math.round(scale * 72));
    const picture = new Uint8Array(format === 'png' ? pixmap.asPNG() : pixmap.asJPEG(90));
    pixmap.destroy();
    return picture;
  }

  listPictures(): PictureIn[] {
    return picturesIn(this.requireDoc());
  }

  takePicture(ref: number): { bytes: Uint8Array; format: PictureFormat } {
    return pictureOut(this.mupdf, this.requireDoc(), ref);
  }

  /** The pages as a PDF of their own, with what is on them, and nothing from the rest of the document. */
  extractPages(pageIndices: number[]): Uint8Array {
    const count = this.requireDoc().countPages();
    const source = this.mupdf.Document.openDocument(new Uint8Array(this.getBytes()), 'application/pdf').asPDF()!;
    const out = new this.mupdf.PDFDocument();
    copyPages(out, source, pageIndices.filter((p) => p >= 0 && p < count));
    return new Uint8Array(out.saveToBuffer('garbage=4,clean,compress').asUint8Array());
  }

  /**
   * Metadata inspection, editing, and deep scrubbing
   */
  inspectMetadata(): PdfMetadata {
    const doc = this.requireDoc();
    const trailer = doc.getTrailer();
    const root = trailer.get('Root');
    const xmpObj = root && !root.isNull() ? root.get('Metadata') : null;
    let hasXmp = false;
    let xmpByteLength = 0;
    if (xmpObj && !xmpObj.isNull() && xmpObj.isStream()) {
      hasXmp = true;
      try {
        xmpByteLength = xmpObj.readStream().asUint8Array().byteLength;
      } catch {
        xmpByteLength = 0;
      }
    }

    let annotationCount = 0;
    let formFieldCount = 0;
    const pageCount = doc.countPages();
    for (let i = 0; i < pageCount; i++) {
      const p = doc.loadPage(i);
      annotationCount += p.getAnnotations().length;
      formFieldCount += p.getWidgets().length;
    }

    let embeddedFileCount = 0;
    try {
      embeddedFileCount = Object.keys(doc.getEmbeddedFiles()).length;
    } catch {
      embeddedFileCount = 0;
    }

    const outlinesObj = root && !root.isNull() ? root.get('Outlines') : null;
    const hasOutlines = Boolean(outlinesObj && !outlinesObj.isNull());

    // Attachments can also hang off the document itself (as in PDF/A-3 invoices), outside the list of names.
    const associated = root && !root.isNull() ? root.get('AF') : null;
    if (associated && associated.isArray()) embeddedFileCount = Math.max(embeddedFileCount, associated.length);

    let hasJavaScript = false;
    if (root && !root.isNull()) {
      const openAction = root.get('OpenAction');
      const aa = root.get('AA');
      const names = root.get('Names');
      const jsTree = names && !names.isNull() ? names.get('JavaScript') : null;
      hasJavaScript = Boolean(
        (jsTree && !jsTree.isNull()) ||
          (aa && !aa.isNull()) ||
          (openAction && !openAction.isNull() && openAction.isDictionary() && openAction.get('S')?.asName() === 'JavaScript')
      );
    }

    return {
      title: doc.getMetaData('info:Title') ?? '',
      author: doc.getMetaData('info:Author') ?? '',
      subject: doc.getMetaData('info:Subject') ?? '',
      keywords: doc.getMetaData('info:Keywords') ?? '',
      creator: doc.getMetaData('info:Creator') ?? '',
      producer: doc.getMetaData('info:Producer') ?? '',
      creationDate: doc.getMetaData('info:CreationDate') ?? '',
      modDate: doc.getMetaData('info:ModDate') ?? '',
      hasXmp,
      xmpByteLength,
      annotationCount,
      formFieldCount,
      embeddedFileCount,
      hasOutlines,
      hasJavaScript,
      pageCount,
      byteLength: this.currentBytes.byteLength
    };
  }

  updateMetadata(fields: Partial<Pick<PdfMetadata, 'title' | 'author' | 'subject' | 'keywords' | 'creator' | 'producer'>>): {
    summary: DocumentSummary;
    bytes: Uint8Array;
  } {
    const doc = this.requireDoc();
    return this.atomically(() => {
      const map: Array<[keyof typeof fields, string]> = [
        ['title', 'info:Title'],
        ['author', 'info:Author'],
        ['subject', 'info:Subject'],
        ['keywords', 'info:Keywords'],
        ['creator', 'info:Creator'],
        ['producer', 'info:Producer']
      ];
      for (const [prop, key] of map) {
        if (fields[prop] !== undefined) {
          doc.setMetaData(key, fields[prop] ?? '');
        }
      }
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  scrubMetadata(options: SanitizeOptions = DEFAULT_SANITIZE_OPTIONS): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    return this.atomically(() => {
      this.applySanitizationInPlace(doc, options);
      const bytes = this.commitAndReload(doc);
      return { summary: this.getSummary(), bytes };
    });
  }

  private applySanitizationInPlace(doc: MuPdfNamespace.PDFDocument, options: SanitizeOptions): void {
    const trailer = doc.getTrailer();
    const root = trailer.get('Root');

    if (options.scrubInfo) {
      const infoKeys = ['info:Title', 'info:Author', 'info:Subject', 'info:Keywords', 'info:Creator', 'info:Producer', 'info:CreationDate', 'info:ModDate'];
      for (const k of infoKeys) {
        try {
          doc.setMetaData(k, '');
        } catch {
          /* ignore */
        }
      }
      trailer.delete('Info');
    }

    // Form fields are flattened: what they show stays on the page, and the fields and their hidden values go.
    if (options.scrubFormFields) {
      doc.bake(false, true);
      for (let i = 0; i < doc.countPages(); i++) {
        const obj = doc.findPage(i);
        const widgets = listOf(obj.get('Annots')).filter((a) => nameOf(a.get('Subtype')) === 'Widget');
        if (widgets.length > 0) removeWidgets(doc, obj, widgets);
      }
      root.delete('AcroForm');
    }

    if (options.scrubAnnotations || options.scrubEmbeddedFiles) {
      for (let i = 0; i < doc.countPages(); i++) {
        const obj = doc.findPage(i);
        const annots = listOf(obj.get('Annots'));
        const kept = annots.filter((a) => {
          const type = nameOf(a.get('Subtype'));
          if (type === 'Widget') return true;
          return !options.scrubAnnotations && type !== 'FileAttachment';
        });
        if (kept.length !== annots.length) setAnnots(doc, obj, kept);
      }
    }

    if (options.scrubXmp) root.delete('Metadata');
    if (options.scrubOutlines) root.delete('Outlines');
    if (options.scrubJavaScript) root.delete('OpenAction');
    const names = root.get('Names');
    if (names.isDictionary()) {
      if (options.scrubJavaScript) names.delete('JavaScript');
      if (options.scrubEmbeddedFiles) names.delete('EmbeddedFiles');
    }

    // The same kinds of data can hang off any page, picture or font, not only the document.
    forEachDictionary(doc, (dict) => {
      // Not in a list of resources, where the same letters may be the name of a font.
      if (!['Type', 'Subtype', 'S', 'FT'].some((key) => dict.get(key).isName())) return;
      if (options.scrubXmp) {
        dict.delete('Metadata');
        dict.delete('PieceInfo');
      }
      if (options.scrubEmbeddedFiles) {
        dict.delete('AF');
        dict.delete('EF');
      }
      if (options.scrubJavaScript) {
        dict.delete('AA');
        dict.delete('JS');
      }
    });
  }

  /** Marks that still have letters under them, in the stripped and reopened file. */
  private findLeaks(marks: RedactionMark[]): RedactionMark[] {
    const doc = this.requireDoc();
    const linesOf = new Map<number, LineEntry[]>();
    return marks.filter((mark) => {
      if (!linesOf.has(mark.pageIndex)) {
        linesOf.set(mark.pageIndex, this.walkPageStructure(doc.loadPage(mark.pageIndex), mark.pageIndex).lines);
      }
      const areas = mark.textRects?.length ? mark.textRects : [shrinkRect(mark.rect, 2)];
      return linesOf.get(mark.pageIndex)!.some((line) =>
        line.chars.some((c) => c.ch.trim().length > 0 && areas.some((area) => rectCenterInside(c.rect, area)))
      );
    });
  }

  private report(marks: RedactionMark[], terms: Set<string>, leaks: RedactionMark[], sanitize?: SanitizeOptions): VerificationReport {
    const meta = this.inspectMetadata();
    const metadataClean = sanitize
      ? (!sanitize.scrubInfo || (!meta.title && !meta.author && !meta.subject && !meta.keywords && !meta.creator && !meta.producer)) &&
        (!sanitize.scrubXmp || !meta.hasXmp)
      : true;
    const hiddenTerms = this.findInHiddenData([...terms]);
    return {
      verified: leaks.length === 0 && hiddenTerms.length === 0 && metadataClean,
      checkedTerms: terms.size,
      leakedTerms: [...new Set(leaks.flatMap((m) => (m.matchedText ? [m.matchedText] : [])))],
      hiddenTerms,
      checkedRegions: marks.length,
      leakedRegions: leaks.length,
      metadataClean,
      outputByteLength: this.currentBytes.byteLength,
      sha256: ''
    };
  }

  /** Which of these words are still in the file's hidden data: its details, bookmarks, comments, fields or tags. */
  private findInHiddenData(terms: string[]): string[] {
    if (terms.length === 0) return [];
    const doc = this.requireDoc();
    const held: string[] = [];
    forEachDictionary(
      doc,
      (dict) => {
        const isXml = dict.isStream() && nameOf(dict.get('Subtype')) === 'XML';
        if (isXml) held.push(new TextDecoder().decode(dict.readStream().asUint8Array()));
      },
      // Dates apart, whose digits would match many a short number.
      (text) => /^D:\d{4}/.test(text) || held.push(text)
    );
    const haystack = normaliseText(held.join('\n'));
    // As whole words, so that a short term does not match the inside of a longer one.
    return terms.filter((t) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(normaliseText(t))}(?![\\p{L}\\p{N}])`, 'iu').test(haystack));
  }

  private commitAndReload(doc: MuPdfNamespace.PDFDocument): Uint8Array {
    const buffer = doc.saveToBuffer('garbage=4,clean,compress');
    const bytes = new Uint8Array(buffer.asUint8Array());
    const reloaded = this.mupdf.Document.openDocument(bytes, 'application/pdf').asPDF();
    if (!reloaded) {
      throw new Error('Failed to reload updated PDF buffer.');
    }
    this.doc = reloaded;
    this.currentBytes = bytes;
    return new Uint8Array(bytes);
  }

  private walkPageStructure(page: MuPdfNamespace.PDFPage, pageIndex: number): { lines: LineEntry[]; images: PageImageBlock[] } {
    const stext = page.toStructuredText('preserve-whitespace,preserve-images');
    const lines: LineEntry[] = [];
    const images: PageImageBlock[] = [];

    let currentChars: CharEntry[] = [];
    let currentRect: PdfRect | null = null;
    let currentFontSize = 11;
    let currentFontName = 'Helvetica';
    let currentColor = '#1B2230';
    let capturedLineMeta = false;

    stext.walk({
      onImageBlock: (bbox) => {
        images.push({
          pageIndex,
          rect: [bbox[0], bbox[1], bbox[2], bbox[3]]
        });
      },
      beginLine: (bbox) => {
        currentChars = [];
        currentRect = [bbox[0], bbox[1], bbox[2], bbox[3]];
        capturedLineMeta = false;
      },
      onChar: (c, origin, font, size, quad, color) => {
        const rect: PdfRect = [
          Math.min(quad[0], quad[2], quad[4], quad[6]),
          Math.min(quad[1], quad[3], quad[5], quad[7]),
          Math.max(quad[0], quad[2], quad[4], quad[6]),
          Math.max(quad[1], quad[3], quad[5], quad[7])
        ];
        // One entry for each UTF-16 unit, so that places in the line's text are places in this list.
        for (let i = 0; i < c.length; i++) currentChars.push({ ch: c[i], rect, origin: [origin[0], origin[1]] });
        if (!capturedLineMeta && c.trim().length > 0) {
          capturedLineMeta = true;
          currentFontSize = Math.round(size * 10) / 10;
          try {
            currentFontName = font.getName() || 'Helvetica';
          } catch {
            currentFontName = 'Helvetica';
          }
          currentColor = rgbUnitToHex(color as number[] | undefined);
        }
      },
      endLine: () => {
        const text = currentChars.map((c) => c.ch).join('');
        if (text.trim().length > 0 && currentRect) {
          lines.push({
            text,
            chars: currentChars,
            rect: currentRect,
            fontSize: currentFontSize,
            fontName: currentFontName,
            colorHex: currentColor
          });
        }
        currentChars = [];
        currentRect = null;
      }
    });

    return { lines, images };
  }

  private requireDoc(): MuPdfNamespace.PDFDocument {
    if (!this.doc) {
      throw new Error('No PDF document is currently loaded.');
    }
    return this.doc;
  }
}

type EngineState = { summary: DocumentSummary; bytes: Uint8Array };

interface FontGlyphs {
  font: MuPdfNamespace.Font;
  /** The glyph that draws each letter. */
  of: Map<string, number>;
}

/** Words to be set letter by letter, from a point along a line. */
interface Setting {
  glyphs: FontGlyphs;
  origin: [number, number];
  angle: number;
}

type PlacedEdit = TextEditItem & { setting?: Setting };

const NO_SCRUBBING = Object.fromEntries(Object.keys(DEFAULT_SANITIZE_OPTIONS).map((key) => [key, false])) as unknown as SanitizeOptions;
/** The most pixels a page is saved as a picture with. */
const MAX_PICTURE = 50e6;
const NOTE_SIZE = 20;
const LEADING = 1.2;

/** A standard font of the same kind, weight and slope as the document's own. */
function lookAlike(family: TextEditItem['font'], fontName: string): string {
  const bold = /bold|black|heavy|semi|demi/i.test(fontName);
  const slanted = /ital|obli/i.test(fontName);
  if (family === 'TiRo') return `Times-${bold ? (slanted ? 'BoldItalic' : 'Bold') : slanted ? 'Italic' : 'Roman'}`;
  const style = `${bold ? 'Bold' : ''}${slanted ? 'Oblique' : ''}`;
  return `${family === 'Cour' ? 'Courier' : 'Helvetica'}${style && `-${style}`}`;
}

/** Width at one point. A space is a quarter of an em if the font has none to copy. */
function widthOf({ font, of }: FontGlyphs, text: string): number {
  let width = 0;
  for (const ch of text) width += of.has(ch) ? font.advanceGlyph(of.get(ch)!, 0) : 0.25;
  return width;
}

/** Draws words and signatures into a page's own content, whichever way the page is turned. */
function drawOnPage(
  mupdf: MuPdfModule,
  doc: MuPdfNamespace.PDFDocument,
  pageIndex: number,
  edits: PlacedEdit[],
  signatures: SignatureItem[]
): void {
  const fonts: Record<string, MuPdfNamespace.PDFObject> = {};
  const images: Record<string, MuPdfNamespace.PDFObject> = {};
  const n = (v: number) => v.toFixed(4);
  const ops: string[] = [];

  edits.forEach((edit, i) => {
    const { glyphs, origin, angle } = edit.setting!;
    const name = `VellumF${pageIndex}x${i}x${doc.countObjects()}`;
    fonts[name] = embed(doc, glyphs);
    const [cos, sin] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    ops.push(`BT ${hexToRgbUnit(edit.colorHex).map(n).join(' ')} rg /${name} ${n(edit.fontSize)} Tf`);
    edit.text.split('\n').forEach((line, row) => {
      let along = 0;
      const down = row * edit.fontSize * LEADING;
      // Word by word, since the font may have no space.
      for (const word of line.split(/(\s+)/)) {
        if (word.trim()) {
          const x = origin[0] + along * cos - down * sin;
          const y = origin[1] + along * sin + down * cos;
          const codes = [...word].map((ch) => glyphs.of.get(ch)!.toString(16).padStart(4, '0')).join('');
          ops.push(`${[cos, sin, sin, -cos, x, y].map(n).join(' ')} Tm <${codes}> Tj`);
        }
        along += widthOf(glyphs, word) * edit.fontSize;
      }
    });
    ops.push('ET');
  });

  signatures.forEach((signature, i) => {
    const name = `VellumS${pageIndex}x${i}x${doc.countObjects()}`;
    images[name] = doc.addImage(new mupdf.Image(signature.image));
    const [x0, y0, x1, y1] = normalizeRect(signature.rect);
    ops.push(`q ${n(x1 - x0)} 0 0 ${n(y0 - y1)} ${n(x0)} ${n(y1)} cm /${name} Do Q`);
  });
  addContent(mupdf, doc, pageIndex, ops, fonts, images);
}

/** Adds drawing to the end of a page's content. It is written as the page is seen: points down from its top left corner. */
function addContent(
  mupdf: MuPdfModule,
  doc: MuPdfNamespace.PDFDocument,
  pageIndex: number,
  drawing: string[],
  newFonts: Record<string, MuPdfNamespace.PDFObject>,
  newImages: Record<string, MuPdfNamespace.PDFObject>
): void {
  const page = doc.loadPage(pageIndex);
  const obj = page.getObject();
  // The page may share its resources with others, so it gets its own copy to add to.
  const copy = (from: MuPdfNamespace.PDFObject) => {
    const to = doc.newDictionary();
    if (from.isDictionary()) from.forEach((value, key) => to.put(key, value));
    return to;
  };
  const resources = copy(obj.getInheritable('Resources'));
  const fonts = copy(resources.get('Font'));
  const images = copy(resources.get('XObject'));
  Object.entries(newFonts).forEach(([name, font]) => fonts.put(name, font));
  Object.entries(newImages).forEach(([name, image]) => images.put(name, image));
  const ops = [`q ${mupdf.Matrix.invert(page.getTransform()).map((v) => v.toFixed(6)).join(' ')} cm`, ...drawing, 'Q'];

  resources.put('Font', fonts);
  resources.put('XObject', images);
  obj.put('Resources', resources);
  // What was there is fenced off, so that nothing it left set changes what is added.
  const contents = doc.newArray();
  contents.push(doc.addStream('q\n', {}));
  const old = obj.get('Contents');
  (old.isArray() ? listOf(old) : [old]).forEach((stream) => {
    if (stream.isStream()) contents.push(stream);
  });
  contents.push(doc.addStream(`\nQ\n${ops.join('\n')}\n`, {}));
  obj.put('Contents', contents);
}

/** Unseen letters, each stretched to the width of the picture it stands over, so that a mark on one takes that one. */
function scanLineOps(line: ScanLine, { font, of }: FontGlyphs): string {
  const [bx0, by0, bx1, by1] = line.baseline;
  const at = (x: number) => by0 + ((x - bx0) / Math.max(1, bx1 - bx0)) * (by1 - by0);
  const middle = (by0 + by1) / 2;
  // Tall enough for capitals to fill the line, and for the tails of letters to be inside it.
  const rise = Math.max(1, middle - line.top) / 0.72;
  const size = Math.max(rise, Math.min(rise * 1.3, (line.bottom - middle) / 0.2));
  const n = (v: number) => v.toFixed(3);
  const ops = ['BT 3 Tr /VellumScan 1 Tf'];
  const put = (ch: string, x0: number, x1: number) => {
    const glyph = of.get(ch);
    if (glyph === undefined) return;
    const stretch = Math.max(0.3, x1 - x0) / (font.advanceGlyph(glyph, 0) || 0.25);
    ops.push(`${n(stretch)} 0 0 ${n(-size)} ${n(x0)} ${n(at(x0))} Tm <${glyph.toString(16).padStart(4, '0')}> Tj`);
  };
  line.words.forEach((word, w) => {
    word.letters.forEach(({ ch, x0, x1 }, i) => put(ch, x0, Math.max(x1, word.letters[i + 1]?.x0 ?? x1)));
    const next = line.words[w + 1]?.letters[0];
    const last = word.letters.at(-1);
    if (next && last) put(' ', last.x1, next.x0);
  });
  ops.push('ET');
  return ops.join('\n');
}

/** Puts a font in the file to be used by glyph number, with a list of its letters so that they can be searched and copied. */
function embed(doc: MuPdfNamespace.PDFDocument, glyphs: FontGlyphs): MuPdfNamespace.PDFObject {
  const font = doc.addFont(glyphs.font);
  const utf16 = (text: string) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('');
  const pairs = [...glyphs.of].map(([ch, glyph]) => `<${glyph.toString(16).padStart(4, '0')}> <${utf16(ch)}>`);
  const blocks: string[] = [];
  // No more than a hundred in a block, by the format's rules.
  for (let i = 0; i < pairs.length; i += 100) {
    const block = pairs.slice(i, i + 100);
    blocks.push(`${block.length} beginbfchar\n${block.join('\n')}\nendbfchar`);
  }
  const map =
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Vellum def /CMapType 2 def\n' +
    `1 begincodespacerange <0000> <ffff> endcodespacerange\n${blocks.join('\n')}\nendcmap end end`;
  font.put('ToUnicode', doc.addStream(map, {}));
  return font;
}

/** The part of a field that holds an entry: the box on the page, or a parent it shares with others. */
function fieldWith(widget: MuPdfNamespace.PDFObject, key: string): MuPdfNamespace.PDFObject {
  let owner = widget;
  while (owner.get(key).isNull() && !owner.get('Parent').isNull()) owner = owner.get('Parent');
  return owner;
}

function onState(widget: MuPdfNamespace.PDFObject): string {
  let state = '';
  const looks = entry(widget, 'AP', 'N');
  if (looks.isDictionary()) {
    looks.forEach((_value, key) => {
      if (key !== 'Off') state = String(key);
    });
  }
  return state;
}

function boundsOfQuad(q: MuPdfNamespace.Quad): PdfRect {
  return [Math.min(q[0], q[2], q[4], q[6]), Math.min(q[1], q[3], q[5], q[7]), Math.max(q[0], q[2], q[4], q[6]), Math.max(q[1], q[3], q[5], q[7])];
}

/** A box's corners in the order its words are read: top left, top right, bottom left, bottom right. */
function quadOf([x0, y0, x1, y1]: PdfRect, angle: number): MuPdfNamespace.Quad {
  if (angle > 45 && angle <= 135) return [x1, y0, x1, y1, x0, y0, x0, y1];
  if (angle < -45 && angle >= -135) return [x0, y1, x0, y0, x1, y1, x1, y0];
  if (Math.abs(angle) > 135) return [x1, y1, x0, y1, x1, y0, x0, y0];
  return [x0, y0, x1, y0, x0, y1, x1, y1];
}

const BASE_FONTS: Record<TextEditItem['font'], string> = { Helv: 'Helvetica', TiRo: 'Times-Roman', Cour: 'Courier' };

/** The file needs a password, or the one given was wrong. The app asks for one. */
export class PasswordError extends Error {
  readonly code = 'password';
}

function runOf(line: LineEntry): Pick<PageTextLine, 'origin' | 'angle' | 'length'> {
  const first = line.chars[0];
  const last = line.chars[line.chars.length - 1];
  const dx = last.origin[0] - first.origin[0];
  const dy = last.origin[1] - first.origin[1];
  const angle = Math.hypot(dx, dy) < 0.5 ? 0 : Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
  const width = line.rect[2] - line.rect[0];
  const height = line.rect[3] - line.rect[1];
  const length = angle % 180 === 0 ? width : angle % 90 === 0 ? height : Math.hypot(dx, dy) + line.fontSize * 0.5;
  return { origin: first.origin, angle, length };
}

/** Special spaces and hyphens as plain ones, one for one, so that places in the text do not move. */
function normaliseText(text: string): string {
  return text.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ').replace(/[\u2010\u2011]/g, '-');
}

/** Some of a line's letters, as a match: where they are and what stands around them. */
function matchOf(line: LineEntry, pageIndex: number, start: number, end: number, id: string): SearchMatch | null {
  const slice = line.chars.slice(start, end).filter((c) => c.ch.trim().length > 0);
  if (slice.length === 0) return null;
  const text = line.text;
  const rect = unionRects(slice.map((c) => c.rect));
  const pad = 1.25;
  const ctxStart = Math.max(0, start - 22);
  const ctxEnd = Math.min(text.length, end + 22);
  return {
    id,
    pageIndex,
    text: text.slice(start, end).trim(),
    context: (ctxStart > 0 ? '…' : '') + text.slice(ctxStart, ctxEnd).trim() + (ctxEnd < text.length ? '…' : ''),
    rect: [Math.max(0, rect[0] - pad), Math.max(0, rect[1] - pad), rect[2] + pad, rect[3] + pad],
    textRects: glyphCores(slice)
  };
}

/** The middle of each letter's box: enough for MuPDF to remove that letter, too little to touch those around it. */
function glyphCores(chars: CharEntry[]): PdfRect[] {
  return chars.map(({ rect: [x0, y0, x1, y1] }) => {
    const dx = (x1 - x0) * 0.35;
    const dy = (y1 - y0) * 0.35;
    return [x0 + dx, y0 + dy, x1 - dx, y1 - dy];
  });
}

/** A text's width at one point, in a base font (about half an em for a letter the font lacks). */
function measure(font: MuPdfNamespace.Font, text: string): number {
  let width = 0;
  for (const ch of text) {
    const glyph = font.encodeCharacter(ch.codePointAt(0)!);
    width += glyph > 0 ? font.advanceGlyph(glyph, 0) : ch.codePointAt(0)! > 0x2e80 ? 1 : 0.6;
  }
  return width;
}

/** A box wide and tall enough for all of an edit's text: anything outside it would be cut off without a word. */
function fitTextBox(edit: TextEditItem, font: MuPdfNamespace.Font, pageWidth: number, pageHeight: number): PdfRect {
  const rect = normalizeRect(edit.rect);
  const size = edit.fontSize;
  const slack = size * 0.5;
  const lines = edit.text.split('\n');
  const longest = Math.max(...lines.map((l) => measure(font, l))) * size + slack;
  const room = Math.max(size * 4, pageWidth - rect[0] - 8);
  const width = Math.min(Math.max(rect[2] - rect[0], longest), room);

  // How many lines it takes once wrapped, word by word; a word longer than a line is broken.
  let count = 0;
  for (const line of lines) {
    let used = 0;
    count++;
    for (const word of line.split(/(?<=\s)/)) {
      const w = measure(font, word) * size;
      if (used > 0 && used + w > width - slack) {
        count++;
        used = 0;
      }
      count += Math.floor(w / (width - slack));
      used += w % (width - slack);
    }
  }
  const height = Math.max(rect[3] - rect[1], count * size * 1.3 + slack);
  if (height > pageHeight) throw new Error('The text is too long to fit on the page. Shorten it or use a smaller size.');
  const top = Math.max(0, Math.min(rect[1], pageHeight - height));
  return [rect[0], top, rect[0] + width, top + height];
}

function nameOf(obj: MuPdfNamespace.PDFObject): string {
  return obj.isName() ? obj.asName() : '';
}

/**
 * Form fields are drawn over the page, so one with a background would hide what is put there. Those are fixed into the
 * page as they look now, and can no longer be filled in. The rest of the form is left as it is.
 */
function fixFieldsUnder(doc: MuPdfNamespace.PDFDocument, drawn: { pageIndex: number; rect: PdfRect }[]): void {
  const covered = new Map<number, MuPdfNamespace.PDFObject[]>();
  for (const pageIndex of new Set(drawn.map((d) => d.pageIndex))) {
    const rects = drawn.filter((d) => d.pageIndex === pageIndex).map((d) => normalizeRect(d.rect));
    const widgets = doc
      .loadPage(pageIndex)
      .getWidgets()
      .filter((w) => {
        const [x0, y0, x1, y1] = normalizeRect(w.getBounds() as PdfRect);
        const background = entry(w.getObject(), 'MK', 'BG');
        const hides = background.isArray() && background.length > 0;
        return hides && rects.some((r) => r[0] < x1 && r[2] > x0 && r[1] < y1 && r[3] > y0);
      })
      .map((w) => w.getObject());
    if (widgets.length > 0) covered.set(pageIndex, widgets);
  }
  if (covered.size === 0) return;

  const gone = new Set([...covered.values()].flat().filter((w) => w.isIndirect()).map((w) => w.asIndirect()));
  const stays = (obj: MuPdfNamespace.PDFObject) => !obj.isIndirect() || !gone.has(obj.asIndirect());
  const listWithout = (list: MuPdfNamespace.PDFObject) => {
    const kept = doc.newArray();
    listOf(list).filter(stays).forEach((x) => kept.push(x));
    return kept;
  };
  const root = doc.getTrailer().get('Root');
  const form = root.get('AcroForm');
  const fields = listWithout(entry(form, 'Fields'));
  // bake() flattens every field in the file, so the others are set aside meanwhile.
  const pages = Array.from({ length: doc.countPages() }, (_, i) => doc.findPage(i));
  const others = pages.map((page) => listOf(page.get('Annots')).filter(stays));
  pages.forEach((page, i) => setAnnots(doc, page, covered.get(i) ?? []));
  doc.bake(false, true);
  pages.forEach((page, i) => setAnnots(doc, page, others[i]));
  for (const widget of [...covered.values()].flat()) {
    const parent = widget.get('Parent');
    if (parent.isDictionary() && parent.get('Kids').isArray()) parent.put('Kids', listWithout(parent.get('Kids')));
  }
  if (form.isDictionary()) {
    form.put('Fields', fields);
    root.put('AcroForm', form);
  }
}

/** Takes form fields off a page and out of the form, emptying them in case something else still points at them. */
function removeWidgets(doc: MuPdfNamespace.PDFDocument, page: MuPdfNamespace.PDFObject, widgets: MuPdfNamespace.PDFObject[]): void {
  const gone = new Set(widgets.filter((w) => w.isIndirect()).map((w) => w.asIndirect()));
  setAnnots(doc, page, listOf(page.get('Annots')).filter((a) => !a.isIndirect() || !gone.has(a.asIndirect())));
  for (const widget of widgets) {
    // The value may sit on the field above, which several boxes can share: it goes from there too.
    let field = widget;
    for (let depth = 0; depth < 16 && field.isDictionary(); depth++) {
      const parent = field.get('Parent');
      for (const key of ['V', 'DV', 'RV', 'TU', 'Opt']) field.delete(key);
      field = parent;
    }
    for (const key of ['AP', 'MK', 'AA', 'A']) widget.delete(key);
  }
  const form = doc.getTrailer().get('Root').get('AcroForm');
  if (!form.isDictionary()) return;
  form.delete('XFA');
  const fields = doc.newArray();
  listOf(form.get('Fields')).forEach((f) => {
    if (!f.isIndirect() || !gone.has(f.asIndirect())) fields.push(f);
  });
  form.put('Fields', fields);
}

/** Visits every dictionary in the file, those inside others included, and optionally every string. */
function forEachDictionary(
  doc: MuPdfNamespace.PDFDocument,
  visit: (dict: MuPdfNamespace.PDFObject) => void,
  onText?: (text: string) => unknown
): void {
  const walk = (obj: MuPdfNamespace.PDFObject, depth: number): void => {
    if (depth > 32) return;
    if (obj.isString()) {
      onText?.(obj.asString());
      return;
    }
    if (!obj.isDictionary() && !obj.isArray()) return;
    if (obj.isDictionary()) visit(obj);
    const inner: MuPdfNamespace.PDFObject[] = [];
    obj.forEach((value) => inner.push(value));
    for (const value of inner) if (!value.isIndirect()) walk(value, depth + 1);
  };
  const count = doc.countObjects();
  for (let i = 1; i < count; i++) {
    // By its number, not resolved: MuPDF only knows a stream by that.
    walk(doc.newIndirect(i), 0);
  }
}

const ALTERNATE_TEXT = ['ActualText', 'Alt', 'E'];

/**
 * Removes the second copy of a page's words that tagged PDFs keep for screen readers and copying: in the page's
 * own drawing instructions, and in the document's tree of tags. MuPDF's redaction leaves both. The cost is that
 * these pages lose their descriptions of pictures.
 */
function purgeAlternateText(doc: MuPdfNamespace.PDFDocument, pages: Set<number>): void {
  const done = new Set<number>();
  const clean = (stream: MuPdfNamespace.PDFObject) => {
    const before = stream.readStream().asUint8Array();
    const after = blankAlternateText(before);
    if (after) stream.writeStream(after);
  };
  const cleanResources = (resources: MuPdfNamespace.PDFObject, depth: number) => {
    if (!resources.isDictionary() || depth > 16) return;
    const properties = resources.get('Properties');
    if (properties.isDictionary()) {
      properties.forEach((p) => {
        if (p.isDictionary()) ALTERNATE_TEXT.forEach((key) => p.delete(key));
      });
    }
    const forms: MuPdfNamespace.PDFObject[] = [];
    const xobjects = resources.get('XObject');
    if (xobjects.isDictionary()) xobjects.forEach((x) => forms.push(x));
    for (const form of forms) {
      if (!form.isStream() || nameOf(form.get('Subtype')) !== 'Form' || done.has(form.asIndirect())) continue;
      done.add(form.asIndirect());
      clean(form);
      cleanResources(form.get('Resources'), depth + 1);
    }
  };

  const pageIds = new Set<number>();
  for (const index of pages) {
    const page = doc.findPage(index);
    pageIds.add(page.asIndirect());
    const contents = page.get('Contents');
    for (const stream of contents.isArray() ? listOf(contents) : [contents]) if (stream.isStream()) clean(stream);
    cleanResources(page.getInheritable('Resources'), 0);
  }

  // A tag belongs to a page if it, or anything inside it, says so.
  const seen = new Set<number>();
  const visit = (node: MuPdfNamespace.PDFObject, depth: number): boolean => {
    if (depth > 200) return false;
    if (node.isArray()) return listOf(node).map((n) => visit(n, depth + 1)).some(Boolean);
    if (!node.isDictionary()) return false;
    if (node.isIndirect()) {
      if (seen.has(node.asIndirect())) return false;
      seen.add(node.asIndirect());
    }
    const pg = node.get('Pg');
    const own = pg.isIndirect() && pageIds.has(pg.asIndirect());
    const inside = visit(node.get('K'), depth + 1);
    if (own || inside) [...ALTERNATE_TEXT, 'T'].forEach((key) => node.delete(key));
    return own || inside;
  };
  const tree = doc.getTrailer().get('Root').get('StructTreeRoot');
  if (tree.isDictionary()) visit(tree.get('K'), 0);
}

/**
 * Empties the /ActualText, /Alt and /E strings in a content stream, or returns null if it has none. It reads
 * strings, comments and inline pictures as whole pieces, so letters inside them are never taken for a name.
 */
function blankAlternateText(source: Uint8Array): Uint8Array | null {
  const text = new TextDecoder('latin1').decode(source);
  if (!text.includes('/')) return null;
  const token = /%[^\r\n]*|\bID\s[\s\S]*?\sEI(?=\s|$)|<<|>>|<[0-9A-Fa-f\s]*>|\/[^\s()<>[\]{}/%]*|\(/g;
  const cuts: Array<[number, number]> = [];
  let blankNext = false;
  for (let m = token.exec(text); m; m = token.exec(text)) {
    let end = token.lastIndex;
    const isString = m[0] === '(' || (m[0][0] === '<' && m[0] !== '<<');
    if (m[0] === '(') {
      for (let depth = 1; depth > 0 && end < text.length; end++) {
        if (text[end] === '\\') end++;
        else if (text[end] === '(') depth++;
        else if (text[end] === ')') depth--;
      }
      token.lastIndex = end;
    }
    if (isString && blankNext) cuts.push([m.index, end]);
    // Names may be written with #xx codes.
    const name = m[0][0] === '/' ? m[0].slice(1).replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))) : '';
    blankNext = ALTERNATE_TEXT.includes(name);
  }
  if (cuts.length === 0) return null;

  // Overwritten in place with spaces: the bytes around them are untouched, whatever their encoding.
  const out = new Uint8Array(source);
  for (const [from, to] of cuts) {
    out.fill(0x20, from, to);
    out[from] = 0x28;
    out[from + 1] = 0x29;
  }
  return out;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeRect(r: PdfRect): PdfRect {
  return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])];
}

function unionRects(rects: PdfRect[]): PdfRect {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const r of rects) {
    if (r[0] < x0) x0 = r[0];
    if (r[1] < y0) y0 = r[1];
    if (r[2] > x1) x1 = r[2];
    if (r[3] > y1) y1 = r[3];
  }
  return [x0, y0, x1, y1];
}

function shrinkRect(r: PdfRect, amount: number): PdfRect {
  const n = normalizeRect(r);
  const dx = Math.min(amount, (n[2] - n[0]) * 0.25);
  const dy = Math.min(amount, (n[3] - n[1]) * 0.25);
  return [n[0] + dx, n[1] + dy, n[2] - dx, n[3] - dy];
}

function rectsOverlap(a: PdfRect, b: PdfRect): boolean {
  return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
}

function rectCenterInside(small: PdfRect, container: PdfRect): boolean {
  const cx = (small[0] + small[2]) / 2;
  const cy = (small[1] + small[3]) / 2;
  return cx >= container[0] && cx <= container[2] && cy >= container[1] && cy <= container[3];
}
