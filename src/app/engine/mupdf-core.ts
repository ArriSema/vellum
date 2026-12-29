import type * as MuPdfNamespace from 'mupdf';
import {
  DEFAULT_SANITIZE_OPTIONS,
  DocumentSummary,
  PageImageBlock,
  PageInfo,
  PageStructure,
  PageTextLine,
  PdfMetadata,
  PdfRect,
  RedactionMark,
  SanitizeOptions,
  SearchMatch,
  TextEditItem,
  VerificationReport,
  hexToRgbUnit,
  rgbUnitToHex
} from './pdf-models';

export type MuPdfModule = typeof MuPdfNamespace;

interface CharEntry {
  ch: string;
  rect: PdfRect;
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

  constructor(private readonly mupdf: MuPdfModule) {}

  loadBytes(bytes: Uint8Array): DocumentSummary {
    const copy = new Uint8Array(bytes);
    const raw = this.mupdf.Document.openDocument(copy, 'application/pdf');
    const pdf = raw.asPDF();
    if (!pdf) {
      throw new Error('The selected file could not be opened as a PDF document.');
    }
    this.doc = pdf;
    this.currentBytes = copy;
    return this.getSummary();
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
        rotation: ((rotation % 360) + 360) % 360
      });
    }
    return {
      pageCount,
      pages,
      metadata: this.inspectMetadata(),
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
        colorHex: line.colorHex
      })),
      images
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
  searchDocument(query: string, options: { regex: boolean; caseSensitive: boolean }): SearchMatch[] {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const doc = this.requireDoc();
    const matches: SearchMatch[] = [];

    let re: RegExp;
    try {
      const flags = options.caseSensitive ? 'g' : 'gi';
      const source = options.regex ? trimmed : escapeRegExp(trimmed);
      re = new RegExp(source, flags);
    } catch (err) {
      throw new Error(`Invalid search pattern: ${(err as Error).message}`);
    }

    const pageCount = doc.countPages();
    let matchCounter = 0;

    for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
      const page = doc.loadPage(pageIndex);
      const { lines } = this.walkPageStructure(page, pageIndex);

      for (const line of lines) {
        re.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = re.exec(line.text)) !== null) {
          if (m[0].length === 0) {
            re.lastIndex++;
            continue;
          }
          const start = m.index;
          const end = start + m[0].length;
          const slice = line.chars.slice(start, end);
          if (slice.length === 0) continue;

          const rect = unionRects(slice.map((c) => c.rect));
          const pad = 1.25;
          const padded: PdfRect = [
            Math.max(0, rect[0] - pad),
            Math.max(0, rect[1] - pad),
            rect[2] + pad,
            rect[3] + pad
          ];

          const ctxStart = Math.max(0, start - 22);
          const ctxEnd = Math.min(line.text.length, end + 22);
          const context =
            (ctxStart > 0 ? '…' : '') +
            line.text.slice(ctxStart, ctxEnd).trim() +
            (ctxEnd < line.text.length ? '…' : '');

          matches.push({
            id: `m-${pageIndex}-${matchCounter++}`,
            pageIndex,
            text: m[0],
            context,
            rect: padded
          });
        }
      }
    }

    return matches;
  }

  /**
   * Permanently burns staged Blackout redactions, Erase redactions, and Text Edits
   * into the PDF via MuPDF's native redaction + FreeText baking pipeline.
   */
  applyEditsAndRedactions(
    redactions: RedactionMark[],
    textEdits: TextEditItem[],
    sanitize?: SanitizeOptions
  ): { summary: DocumentSummary; bytes: Uint8Array; verification: VerificationReport } {
    const doc = this.requireDoc();
    const pageCount = doc.countPages();

    // Group operations by page
    const redactionsByPage = new Map<number, RedactionMark[]>();
    for (const r of redactions) {
      if (r.pageIndex < 0 || r.pageIndex >= pageCount) continue;
      const list = redactionsByPage.get(r.pageIndex) ?? [];
      list.push(r);
      redactionsByPage.set(r.pageIndex, list);
    }

    const editsByPage = new Map<number, TextEditItem[]>();
    for (const e of textEdits) {
      if (e.pageIndex < 0 || e.pageIndex >= pageCount) continue;
      const list = editsByPage.get(e.pageIndex) ?? [];
      list.push(e);
      editsByPage.set(e.pageIndex, list);
    }

    for (let p = 0; p < pageCount; p++) {
      const pageRedactions = redactionsByPage.get(p) ?? [];
      const pageEdits = editsByPage.get(p) ?? [];
      if (pageRedactions.length === 0 && pageEdits.length === 0) continue;

      const page = doc.loadPage(p);

      // 1. Apply TRUE ERASE redactions AND replace-text original glyph erasures (black_boxes = false)
      const erases = pageRedactions.filter((r) => r.mode === 'erase');
      const textReplacements = pageEdits.filter((e) => e.kind === 'replace' && e.originalRect);

      if (erases.length > 0 || textReplacements.length > 0) {
        for (const item of erases) {
          const annot = page.createAnnotation('Redact');
          annot.setRect(normalizeRect(item.rect));
          annot.update();
        }
        for (const rep of textReplacements) {
          if (!rep.originalRect) continue;
          const annot = page.createAnnotation('Redact');
          annot.setRect(normalizeRect(rep.originalRect));
          annot.update();
        }
        page.applyRedactions(
          false,
          this.mupdf.PDFPage.REDACT_IMAGE_PIXELS,
          this.mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_TOUCHED,
          this.mupdf.PDFPage.REDACT_TEXT_REMOVE
        );
      }

      // 2. Apply TRUE BLACKOUT redactions (strips underlying text, images, and vector art)
      const blackouts = pageRedactions.filter((r) => r.mode === 'blackout');
      if (blackouts.length > 0) {
        // First strip underlying content with black_boxes = false if custom color/label is requested,
        // or true for pure black. Using black_boxes = false + baked Square/FreeText guarantees exact
        // custom fill color + crisp centered exemption labels while still executing full MuPDF content stripping!
        // For pure black with no label, MuPDF's native black_boxes = true paints solid black directly.
        const pureBlack = blackouts.filter((b) => b.colorHex.toUpperCase() === '#000000' && !b.label.trim());
        const styledBlackouts = blackouts.filter((b) => b.colorHex.toUpperCase() !== '#000000' || b.label.trim().length > 0);

        if (pureBlack.length > 0) {
          for (const item of pureBlack) {
            const annot = page.createAnnotation('Redact');
            annot.setRect(normalizeRect(item.rect));
            annot.update();
          }
          page.applyRedactions(
            true,
            this.mupdf.PDFPage.REDACT_IMAGE_PIXELS,
            this.mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_TOUCHED,
            this.mupdf.PDFPage.REDACT_TEXT_REMOVE
          );
        }

        if (styledBlackouts.length > 0) {
          for (const item of styledBlackouts) {
            const annot = page.createAnnotation('Redact');
            annot.setRect(normalizeRect(item.rect));
            annot.update();
          }
          page.applyRedactions(
            false,
            this.mupdf.PDFPage.REDACT_IMAGE_PIXELS,
            this.mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_TOUCHED,
            this.mupdf.PDFPage.REDACT_TEXT_REMOVE
          );

          for (const item of styledBlackouts) {
            const rect = normalizeRect(item.rect);
            const fillRgb = hexToRgbUnit(item.colorHex);
            const labelText = item.label.trim();
            const boxHeight = Math.max(8, rect[3] - rect[1]);
            const fontSize = Math.max(7, Math.min(11, boxHeight * 0.58));

            const ft = page.createAnnotation('FreeText');
            ft.setRect(rect);
            ft.setColor(fillRgb);
            ft.setBorderWidth(0);
            ft.setDefaultAppearance('Helv', fontSize, [1, 1, 1]);
            ft.setQuadding(1);
            ft.setContents(labelText || ' ');
            ft.update();
          }
        }
      }

      // 3. Place new/replacement text via FreeText annotations (baked permanently below)
      for (const edit of pageEdits) {
        if (!edit.text.trim()) continue;
        const rect = normalizeRect(edit.rect);
        const ft = page.createAnnotation('FreeText');
        // Ensure enough height so FreeText doesn't clip descenders
        const minHeight = Math.max(rect[3] - rect[1], edit.fontSize * 1.45);
        ft.setRect([rect[0], rect[1], Math.max(rect[2], rect[0] + 40), rect[1] + minHeight]);
        ft.setContents(edit.text);
        ft.setDefaultAppearance(edit.font, edit.fontSize, hexToRgbUnit(edit.colorHex));
        ft.setBorderWidth(0);
        ft.update();
      }
    }

    // Bake all newly placed FreeText/Square redaction labels & text edits permanently into PDF content streams
    if (textEdits.length > 0 || redactions.some((r) => r.mode === 'blackout' && (r.colorHex.toUpperCase() !== '#000000' || r.label.trim().length > 0))) {
      doc.bake(true, false);
    }

    if (sanitize) {
      this.applySanitizationInPlace(doc, sanitize);
    }

    const savedBytes = this.commitAndReload(doc);
    const verification = this.verifyRedactions(redactions, sanitize);
    return { summary: this.getSummary(), bytes: savedBytes, verification };
  }

  /**
   * Page management operations
   */
  rotatePage(pageIndex: number, deltaDegrees: 90 | -90): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    const page = doc.loadPage(pageIndex);
    const pageObj = page.getObject();
    const rotObj = pageObj.getInheritable('Rotate');
    const current = rotObj && !rotObj.isNull() ? rotObj.asNumber() : 0;
    const next = (((current + deltaDegrees) % 360) + 360) % 360;
    pageObj.put('Rotate', doc.newInteger(next));
    const bytes = this.commitAndReload(doc);
    return { summary: this.getSummary(), bytes };
  }

  reorderPages(newOrder: number[]): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    if (newOrder.length === 0) {
      throw new Error('A PDF document must keep at least one page.');
    }
    doc.rearrangePages(newOrder);
    const bytes = this.commitAndReload(doc);
    return { summary: this.getSummary(), bytes };
  }

  deletePage(pageIndex: number): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    if (doc.countPages() <= 1) {
      throw new Error('Cannot delete the only remaining page.');
    }
    doc.deletePage(pageIndex);
    const bytes = this.commitAndReload(doc);
    return { summary: this.getSummary(), bytes };
  }

  duplicatePage(pageIndex: number): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    const count = doc.countPages();
    const order: number[] = [];
    for (let i = 0; i < count; i++) {
      order.push(i);
      if (i === pageIndex) order.push(i);
    }
    doc.rearrangePages(order);
    const bytes = this.commitAndReload(doc);
    return { summary: this.getSummary(), bytes };
  }

  insertBlankPage(afterIndex: number): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    const refIndex = Math.max(0, Math.min(afterIndex, doc.countPages() - 1));
    const bounds = doc.loadPage(refIndex).getBounds();
    const width = Math.max(100, bounds[2] - bounds[0]);
    const height = Math.max(100, bounds[3] - bounds[1]);
    const blankObj = doc.addPage([0, 0, width, height], 0, doc.newDictionary(), '');
    doc.insertPage(afterIndex + 1, blankObj);
    const bytes = this.commitAndReload(doc);
    return { summary: this.getSummary(), bytes };
  }

  mergePdfBytes(otherBytes: Uint8Array, insertAt?: number): { summary: DocumentSummary; bytes: Uint8Array; addedPages: number } {
    const doc = this.requireDoc();
    const srcRaw = this.mupdf.Document.openDocument(new Uint8Array(otherBytes), 'application/pdf');
    const srcPdf = srcRaw.asPDF();
    if (!srcPdf) {
      throw new Error('The file to merge is not a valid PDF.');
    }
    const srcCount = srcPdf.countPages();
    const target = insertAt !== undefined ? insertAt : doc.countPages();
    for (let i = 0; i < srcCount; i++) {
      doc.graftPage(target + i, srcPdf, i);
    }
    const bytes = this.commitAndReload(doc);
    return { summary: this.getSummary(), bytes, addedPages: srcCount };
  }

  extractPages(pageIndices: number[]): Uint8Array {
    const doc = this.requireDoc();
    const out = new this.mupdf.PDFDocument();
    for (const idx of pageIndices) {
      if (idx >= 0 && idx < doc.countPages()) {
        out.graftPage(-1, doc, idx);
      }
    }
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
  }

  scrubMetadata(options: SanitizeOptions = DEFAULT_SANITIZE_OPTIONS): { summary: DocumentSummary; bytes: Uint8Array } {
    const doc = this.requireDoc();
    this.applySanitizationInPlace(doc, options);
    const bytes = this.commitAndReload(doc);
    return { summary: this.getSummary(), bytes };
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

    if (root && !root.isNull()) {
      if (options.scrubXmp) {
        root.delete('Metadata');
      }
      if (options.scrubOutlines) {
        root.delete('Outlines');
      }
      if (options.scrubFormFields) {
        root.delete('AcroForm');
      }
      if (options.scrubJavaScript) {
        root.delete('OpenAction');
        root.delete('AA');
        const names = root.get('Names');
        if (names && !names.isNull()) {
          names.delete('JavaScript');
        }
      }
      if (options.scrubEmbeddedFiles) {
        const names = root.get('Names');
        if (names && !names.isNull()) {
          names.delete('EmbeddedFiles');
        }
      }
    }

    if (options.scrubAnnotations) {
      const count = doc.countPages();
      for (let i = 0; i < count; i++) {
        const page = doc.loadPage(i);
        const annots = page.getAnnotations();
        for (const a of annots) {
          page.deleteAnnotation(a);
        }
        page.getObject().delete('Annots');
      }
    }
  }

  private verifyRedactions(redactions: RedactionMark[], sanitize?: SanitizeOptions): VerificationReport {
    const doc = this.requireDoc();
    const leakedTerms: string[] = [];
    const checkedTermSet = new Set<string>();

    // Check search-sourced terms
    for (const r of redactions) {
      if (r.matchedText && r.matchedText.trim().length > 0) {
        const term = r.matchedText.trim();
        const key = `${r.pageIndex}::${term}`;
        if (checkedTermSet.has(key)) continue;
        checkedTermSet.add(key);

        if (r.pageIndex < doc.countPages()) {
          const pageText = doc.loadPage(r.pageIndex).toStructuredText('preserve-whitespace').asText();
          if (pageText.includes(term)) {
            // Confirm whether any remaining occurrence overlaps the redacted rectangle
            const { lines } = this.walkPageStructure(doc.loadPage(r.pageIndex), r.pageIndex);
            const stillInside = lines.some(
              (line) => line.text.includes(term) && rectsOverlap(line.rect, shrinkRect(r.rect, 1))
            );
            if (stillInside) {
              leakedTerms.push(term);
            }
          }
        }
      }
    }

    // Check geometric overlap for all redacted regions
    let leakedRegions = 0;
    for (const r of redactions) {
      if (r.pageIndex >= doc.countPages()) continue;
      // Skip label text intentionally burned on top of styled blackouts
      if (r.mode === 'blackout' && r.label.trim().length > 0) continue;
      const page = doc.loadPage(r.pageIndex);
      const { lines } = this.walkPageStructure(page, r.pageIndex);
      const inner = shrinkRect(r.rect, 2);
      const charInside = lines.some((l) => l.chars.some((c) => c.ch.trim().length > 0 && rectCenterInside(c.rect, inner)));
      if (charInside) {
        leakedRegions++;
      }
    }

    const meta = this.inspectMetadata();
    const metadataClean = sanitize
      ? (!sanitize.scrubInfo || (!meta.title && !meta.author && !meta.subject && !meta.keywords && !meta.creator)) &&
        (!sanitize.scrubXmp || !meta.hasXmp)
      : true;

    return {
      verified: leakedTerms.length === 0 && leakedRegions === 0 && metadataClean,
      checkedTerms: checkedTermSet.size,
      leakedTerms,
      checkedRegions: redactions.length,
      leakedRegions,
      metadataClean,
      outputByteLength: this.currentBytes.byteLength,
      sha256: ''
    };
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
      onChar: (c, _origin, font, size, quad, color) => {
        const rect: PdfRect = [
          Math.min(quad[0], quad[2], quad[4], quad[6]),
          Math.min(quad[1], quad[3], quad[5], quad[7]),
          Math.max(quad[0], quad[2], quad[4], quad[6]),
          Math.max(quad[1], quad[3], quad[5], quad[7])
        ];
        currentChars.push({ ch: c, rect });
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
