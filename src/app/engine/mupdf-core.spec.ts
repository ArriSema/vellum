import * as mupdf from 'mupdf';
import { describe, expect, it } from 'vitest';
import { MuPdfCore } from './mupdf-core';
import { DEFAULT_SANITIZE_OPTIONS, PII_PRESETS, RedactionMark, TextEditItem } from './pdf-models';

describe('MuPdfCore — True Redaction & PDF Editing Engine', () => {
  it('generates the 3-page sample PDF with PII, an embedded image, and Info + XMP metadata', () => {
    const core = new MuPdfCore(mupdf);
    const { summary } = core.loadSampleDocument();

    expect(summary.pageCount).toBe(3);
    expect(summary.metadata.author).toContain('van der Merwe');
    expect(summary.metadata.hasXmp).toBe(true);
    expect(summary.metadata.xmpByteLength).toBeGreaterThan(0);

    const p1 = core.getPageStructure(0);
    expect(p1.lines.length).toBeGreaterThan(10);
    expect(p1.images.length).toBe(1);
  });

  it('Blackout permanently strips underlying text while preserving adjacent selectable text', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();

    const hits = core.searchDocument('8804195124083', { regex: false, caseSensitive: false });
    expect(hits.length).toBe(1);

    const marks: RedactionMark[] = [
      {
        id: 'b1',
        pageIndex: hits[0].pageIndex,
        rect: hits[0].rect,
        mode: 'blackout',
        colorHex: '#000000',
        label: '',
        source: 'search',
        matchedText: hits[0].text
      }
    ];

    const { bytes, verification } = core.applyEditsAndRedactions(marks, []);
    expect(verification.verified).toBe(true);
    expect(verification.leakedTerms).toEqual([]);
    expect(verification.leakedRegions).toBe(0);

    // Independently re-open saved PDF bytes to verify zero leakage
    const fresh = new MuPdfCore(mupdf);
    fresh.loadBytes(bytes);
    const p1Text = fresh.extractPageText(0);
    expect(p1Text).not.toContain('8804195124083');
    expect(p1Text).toContain('Primary Claimant: Thabo Mokoena');
  });

  it('Erase permanently strips underlying text and image pixels cleanly without drawing a black box', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();

    const p1 = core.getPageStructure(0);
    expect(p1.images.length).toBe(1);
    const imageRect = p1.images[0].rect;

    const cardHits = core.searchDocument('4532-8910-4421-7789', { regex: false, caseSensitive: false });
    expect(cardHits.length).toBe(2);

    const marks: RedactionMark[] = [
      {
        id: 'e1',
        pageIndex: cardHits[0].pageIndex,
        rect: cardHits[0].rect,
        mode: 'erase',
        colorHex: '#FFFFFF',
        label: '',
        source: 'search',
        matchedText: cardHits[0].text
      },
      {
        id: 'e2',
        pageIndex: 0,
        rect: imageRect,
        mode: 'erase',
        colorHex: '#FFFFFF',
        label: '',
        source: 'manual'
      }
    ];

    const { bytes, verification } = core.applyEditsAndRedactions(marks, []);
    expect(verification.verified).toBe(true);

    // Verify card number is stripped and erased image area renders pure white (not black!)
    const freshDoc = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()!;
    const page = freshDoc.loadPage(0);
    const text = page.toStructuredText('preserve-whitespace').asText();
    expect(text).not.toContain('4532-8910-4421-7789');

    const pix = page.toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true);
    const pixels = pix.getPixels();
    const cx = Math.round((imageRect[0] + imageRect[2]) / 2);
    const cy = Math.round((imageRect[1] + imageRect[3]) / 2);
    const idx = (cy * pix.getWidth() + cx) * 3;
    expect(pixels[idx]).toBeGreaterThan(245);
    expect(pixels[idx + 1]).toBeGreaterThan(245);
    expect(pixels[idx + 2]).toBeGreaterThan(245);
  });

  it('Search-and-Redact with PII email regex strips all emails across all pages', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();

    const emailPreset = PII_PRESETS.find((p) => p.id === 'email')!;
    const matches = core.searchDocument(emailPreset.pattern, { regex: true, caseSensitive: false });
    expect(matches.length).toBeGreaterThanOrEqual(4);

    const marks: RedactionMark[] = matches.map((m, idx) => ({
      id: `s-${idx}`,
      pageIndex: m.pageIndex,
      rect: m.rect,
      mode: 'blackout',
      colorHex: '#1B2230',
      label: 'PII',
      source: 'search',
      matchedText: m.text
    }));

    const { bytes } = core.applyEditsAndRedactions(marks, []);
    const fresh = new MuPdfCore(mupdf);
    fresh.loadBytes(bytes);

    const remaining = fresh.searchDocument(emailPreset.pattern, { regex: true, caseSensitive: false });
    expect(remaining.length).toBe(0);
  });

  it('edits existing PDF text in-place and bakes replacement permanently into the page stream', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();

    const p2 = core.getPageStructure(1);
    const targetLine = p2.lines.find((l) => l.text.includes('PENDING FINAL COUNSEL REVIEW'));
    expect(targetLine).toBeDefined();

    const edit: TextEditItem = {
      id: 'txt-1',
      pageIndex: 1,
      kind: 'replace',
      originalRect: [
        targetLine!.rect[0] - 1,
        targetLine!.rect[1] - 1,
        targetLine!.rect[2] + 1,
        targetLine!.rect[3] + 1
      ],
      rect: [targetLine!.rect[0], targetLine!.rect[1], targetLine!.rect[2] + 80, targetLine!.rect[3] + 6],
      text: 'Draft Status: APPROVED FOR RELEASE',
      font: 'Helv',
      fontSize: 11,
      colorHex: '#1B2230'
    };

    const { bytes } = core.applyEditsAndRedactions([], [edit]);
    const freshDoc = mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()!;
    const p2After = freshDoc.loadPage(1);
    const textAfter = p2After.toStructuredText('preserve-whitespace').asText();

    expect(textAfter).not.toContain('PENDING FINAL COUNSEL REVIEW');
    expect(textAfter).toContain('APPROVED FOR RELEASE');
    expect(p2After.getAnnotations().length).toBe(0);
  });

  it('supports page management: rotate, duplicate, reorder, insert blank, delete, extract, and merge', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();

    // Rotate page 0
    const rotated = core.rotatePage(0, 90);
    expect(rotated.summary.pages[0].rotation).toBe(90);

    // Duplicate page 0 -> 4 pages
    const duped = core.duplicatePage(0);
    expect(duped.summary.pageCount).toBe(4);

    // Insert blank page -> 5 pages
    const blanked = core.insertBlankPage(3);
    expect(blanked.summary.pageCount).toBe(5);

    // Delete page 4 -> 4 pages
    const deleted = core.deletePage(4);
    expect(deleted.summary.pageCount).toBe(4);

    // Extract page 0 and merge it back -> 5 pages
    const extractedBytes = core.extractPages([0]);
    const merged = core.mergePdfBytes(extractedBytes);
    expect(merged.addedPages).toBe(1);
    expect(merged.summary.pageCount).toBe(5);

    // Reorder to keep first 2 pages swapped
    const reordered = core.reorderPages([1, 0]);
    expect(reordered.summary.pageCount).toBe(2);
  });

  it('updates and deeply scrubs Info dictionary and XMP metadata', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();

    const updated = core.updateMetadata({ title: 'Public Release Copy' });
    expect(updated.summary.metadata.title).toBe('Public Release Copy');

    const scrubbed = core.scrubMetadata(DEFAULT_SANITIZE_OPTIONS);
    expect(scrubbed.summary.metadata.title).toBe('');
    expect(scrubbed.summary.metadata.author).toBe('');
    expect(scrubbed.summary.metadata.creator).toBe('');
    expect(scrubbed.summary.metadata.hasXmp).toBe(false);
    expect(scrubbed.summary.metadata.annotationCount).toBe(0);
  });
});
