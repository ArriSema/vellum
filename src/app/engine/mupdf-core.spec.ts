import * as mupdf from 'mupdf';
import { describe, expect, it } from 'vitest';
import { MuPdfCore, PasswordError } from './mupdf-core';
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

/** A one-page PDF drawn from the given content, with Helvetica as /F1; `extra` can add to it. */
function pdf(content: string, extra?: (doc: mupdf.PDFDocument, page: mupdf.PDFObject) => void): Uint8Array {
  const doc = new mupdf.PDFDocument();
  const resources = doc.newDictionary();
  const fonts = doc.newDictionary();
  fonts.put('F1', doc.addSimpleFont(new mupdf.Font('Helvetica')));
  resources.put('Font', fonts);
  doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, resources, content));
  extra?.(doc, doc.findPage(0));
  return new Uint8Array(doc.saveToBuffer('').asUint8Array());
}
const line = (y: number, text: string, x = 56) => `BT /F1 11 Tf ${x} ${y} Td (${text}) Tj ET\n`;
const open = (bytes: Uint8Array) => mupdf.Document.openDocument(bytes, 'application/pdf').asPDF()!;
/** Everything in the file, uncompressed, to look for what should have gone. */
const raw = (bytes: Uint8Array) => new TextDecoder('latin1').decode(open(bytes).saveToBuffer('decompress').asUint8Array());
function load(bytes: Uint8Array): MuPdfCore {
  const core = new MuPdfCore(mupdf);
  core.loadBytes(bytes);
  return core;
}
const region = (rect: [number, number, number, number], extra: Partial<RedactionMark> = {}): RedactionMark => ({
  id: 'r', pageIndex: 0, rect, mode: 'blackout', colorHex: '#000000', label: '', source: 'manual', ...extra
});
const find = (core: MuPdfCore, query: string, extra: Partial<RedactionMark> = {}): RedactionMark[] =>
  core.searchDocument(query, { regex: false, caseSensitive: false }).map((m) => ({
    ...region(m.rect), pageIndex: m.pageIndex, source: 'search', matchedText: m.text, textRects: m.textRects, ...extra
  }));
function pixel(core: MuPdfCore, x: number, y: number): number[] {
  const pix = open(core.getBytes()).loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false, true);
  const at = (y * pix.getWidth() + x) * 3;
  return Array.from(pix.getPixels().slice(at, at + 3));
}

describe('what redaction removes', () => {
  it('leaves the neighbouring letters and the lines close above and below a match', () => {
    const core = load(pdf(line(700, 'line one keep') + line(689, 'SECRET') + line(678, 'line three keep') + line(600, 'abc123xyz')));
    core.applyEditsAndRedactions([...find(core, 'SECRET'), ...find(core, '123')], []);
    const text = core.extractPageText(0);
    expect(text).toContain('line one keep');
    expect(text).toContain('line three keep');
    expect(text).toMatch(/abc\s*xyz/);
    expect(text).not.toMatch(/SECRET|123/);
  });

  it('removes a match set vertically, first letter to last', () => {
    const core = load(pdf('BT /F1 11 Tf 0 1 -1 0 300 400 Tm (SECRETWORD) Tj ET'));
    const { bytes, verification } = core.applyEditsAndRedactions(find(core, 'SECRETWORD'), []);
    expect(verification.verified).toBe(true);
    expect(load(bytes).extractPageText(0).trim()).toBe('');
  });

  it('removes the second copy of the words that a tagged PDF keeps', () => {
    const bytes = pdf(`/Span <</ActualText (SECRET \\(NAME\\))/E <534543524554>>> BDC\n${line(700, 'SECRET NAME')}EMC\n`, (doc, page) => {
      const root = doc.getTrailer().get('Root');
      const tag = doc.newDictionary();
      tag.put('S', doc.newName('P'));
      tag.put('Pg', page);
      tag.put('Alt', doc.newString('SECRET NAME'));
      const tree = doc.newDictionary();
      tree.put('K', doc.addObject(tag));
      root.put('StructTreeRoot', doc.addObject(tree));
    });
    const core = load(bytes);
    const result = core.applyEditsAndRedactions([region([50, 75, 250, 105])], []);
    expect(raw(result.bytes)).not.toMatch(/SECRET|534543524554/i);
    expect(result.verification.verified).toBe(true);
  });

  it('removes comments, links and form fields under a mark, and keeps the rest', () => {
    const bytes = pdf(line(700, 'mail bob here'), (doc) => {
      const page = doc.loadPage(0);
      page.createLink([50, 80, 200, 100], 'mailto:bob@secret.example');
      const note = page.createAnnotation('Text');
      note.setRect([60, 82, 75, 97]);
      note.setContents('NOTESECRET');
      const far = page.createAnnotation('Text');
      far.setRect([400, 400, 420, 420]);
      far.setContents('FARNOTE');
      const widget = doc.newDictionary();
      widget.put('Type', doc.newName('Annot'));
      widget.put('Subtype', doc.newName('Widget'));
      widget.put('FT', doc.newName('Tx'));
      widget.put('T', doc.newString('account'));
      widget.put('V', doc.newString('FIELDSECRET'));
      const rect = doc.newArray();
      [56, 690, 256, 710].forEach((n) => rect.push(doc.newInteger(n)));
      widget.put('Rect', rect);
      const ref = doc.addObject(widget);
      doc.findPage(0).get('Annots').push(ref);
      const fields = doc.newArray();
      fields.push(ref);
      const form = doc.newDictionary();
      form.put('Fields', fields);
      doc.getTrailer().get('Root').put('AcroForm', form);
    });
    const core = load(bytes);
    expect(core.getSummary().metadata.formFieldCount).toBe(1);
    const result = core.applyEditsAndRedactions([region([50, 75, 260, 105], { label: 'PII' })], []);
    const left = raw(result.bytes);
    expect(left).not.toMatch(/bob@secret|NOTESECRET|FIELDSECRET/);
    expect(left).toContain('FARNOTE');
    expect(result.summary.metadata.annotationCount).toBe(1);
  });

  it('draws the box in its colour with the label whole, and checks what is under it', () => {
    const core = load(pdf(line(700, 'Secret')));
    const result = core.applyEditsAndRedactions([region([50, 80, 100, 100], { label: 'CONFIDENTIAL', colorHex: '#2B5FA8' })], []);
    expect(core.extractPageText(0).trim()).toBe('CONFIDENTIAL');
    expect(pixel(core, 51, 98)).toEqual([43, 95, 168]);
    expect(result.verification).toMatchObject({ verified: true, checkedRegions: 1, leakedRegions: 0 });
  });

  it('says so when a redacted word is still in the file’s hidden data, and not once that is scrubbed', () => {
    const first = new MuPdfCore(mupdf);
    first.loadSampleDocument();
    const kept = first.applyEditsAndRedactions(find(first, 'Thabo Mokoena'), []);
    expect(kept.verification.hiddenTerms).toEqual(['Thabo Mokoena']);
    expect(kept.verification.verified).toBe(false);

    const second = new MuPdfCore(mupdf);
    second.loadSampleDocument();
    const scrubbed = second.applyEditsAndRedactions(find(second, 'Thabo Mokoena'), [], DEFAULT_SANITIZE_OPTIONS);
    expect(scrubbed.verification.verified).toBe(true);
    expect(raw(scrubbed.bytes)).not.toContain('Mokoena');
  });

  it('finds redacted words in XMP metadata', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();
    const result = core.applyEditsAndRedactions([region([0, 0, 1, 1], { matchedText: 'A. van der Merwe' })], [], {
      ...DEFAULT_SANITIZE_OPTIONS,
      scrubXmp: false
    });
    expect(result.verification.hiddenTerms).toEqual(['A. van der Merwe']);
  });
});

describe('search', () => {
  it('finds a phrase across a line break or a non-breaking space', () => {
    const core = load(pdf(line(700, 'signed by Thabo') + line(686, 'Mokoena today') + line(600, 'also Thabo\\240Mokoena')));
    const marks = find(core, 'Thabo Mokoena');
    expect(marks.map((m) => m.matchedText!.replace(/\u00a0/g, ' ')).sort()).toEqual(['Mokoena', 'Thabo', 'Thabo Mokoena']);
    core.applyEditsAndRedactions(marks, []);
    expect(core.extractPageText(0)).not.toMatch(/Thabo|Mokoena/);
    expect(core.extractPageText(0)).toContain('signed by');
  });

  it('takes whole values, and no ordinary words, for the ready-made patterns', () => {
    const lines = [
      'Reference number 42 and the Accountant', 'ID 8804195124083', 'Due R 148500.00 now', 'Call +44 20 7946 0958',
      'or 020 7946 0958', 'or \\(212\\) 555-0187', 'or 082 555 0194', 'IBAN GB82 WEST 1234 5698 7654 32',
      'Amex 3782 822463 10005', 'card 4532891044217789', 'REF-2026-88412-ZA'
    ];
    const core = load(pdf(lines.map((l, i) => line(700 - i * 20, l)).join('')));
    const hits = (id: string) => {
      const preset = PII_PRESETS.find((p) => p.id === id)!;
      return core.searchDocument(preset.pattern, { regex: true, caseSensitive: !!preset.caseSensitive }).map((m) => m.text);
    };
    expect(hits('phone')).toEqual(['+44 20 7946 0958', '020 7946 0958', '(212) 555-0187', '082 555 0194']);
    expect(hits('id-number')).toEqual(['8804195124083']);
    expect(hits('card')).toEqual(['3782 822463 10005', '4532891044217789']);
    expect(hits('account')).toEqual(['GB82 WEST 1234 5698 7654 32', 'REF-2026-88412-ZA']);
    expect(hits('currency')).toEqual(['R 148500.00']);
  });
});

describe('text edits', () => {
  const replace = (core: MuPdfCore, text: string): TextEditItem => {
    const old = core.getPageStructure(0).lines[0];
    return { id: 't', pageIndex: 0, kind: 'replace', originalRect: old.rect, rect: old.rect, text, font: 'Helv', fontSize: 11, colorHex: '#000000' };
  };

  it('keeps every word of a replacement longer than the old line', () => {
    const core = load(pdf(line(700, 'short')));
    const text = `${'a much longer sentence that has to wrap '.repeat(5)}ENDWORD`;
    core.applyEditsAndRedactions([], [replace(core, text)]);
    expect(core.extractPageText(0).replace(/\s+/g, ' ').trim()).toBe(text);
  });

  it('sets a replacement on the line the old words stood on', () => {
    const core = load(pdf(line(700, 'before')));
    const old = core.getPageStructure(0).lines[0].rect;
    core.applyEditsAndRedactions([], [replace(core, 'before')]);
    core.getPageStructure(0).lines[0].rect.forEach((v, i) => expect(Math.abs(v - old[i])).toBeLessThan(0.6));
  });

  it('keeps the coloured panel behind a replaced line, and the document’s comments as comments', () => {
    const core = load(
      pdf(`0.8 0.9 1 rg 40 600 400 150 re f 0 g\n${line(700, 'on panel')}`, (doc) => {
        const note = doc.loadPage(0).createAnnotation('Text');
        note.setRect([400, 400, 420, 420]);
        note.setContents('Please check');
      })
    );
    const before = pixel(core, 300, 180);
    const result = core.applyEditsAndRedactions([], [replace(core, 'edited')]);
    expect(pixel(core, 300, 180)).toEqual(before);
    expect(result.summary.metadata.annotationCount).toBe(1);
    expect(core.extractPageText(0)).toContain('edited');
  });
});

describe('documents and pages', () => {
  it('keeps the open document when a password-protected one is refused', () => {
    const locked = new Uint8Array(open(pdf(line(700, 'locked'))).saveToBuffer('encrypt=aes-256,user-password=a,owner-password=b').asUint8Array());
    const core = load(pdf(line(700, 'first')));
    expect(() => core.loadBytes(locked)).toThrow(/password/);
    expect(() => core.mergePdfBytes(locked)).toThrow(/password/);
    expect(core.extractPageText(0)).toContain('first');
  });

  it('makes a duplicate that is a page of its own', () => {
    const core = load(pdf(line(700, 'SECRET')));
    core.duplicatePage(0);
    expect(core.rotatePage(0, 90).summary.pages.map((p) => p.rotation)).toEqual([90, 0]);
    core.rotatePage(0, -90);
    core.applyEditsAndRedactions([region([50, 75, 250, 105])], []);
    expect(core.extractPageText(0)).not.toContain('SECRET');
    expect(core.extractPageText(1)).toContain('SECRET');
  });

  it('leaves nothing of a deleted page in the file, even when a tag still points at it', () => {
    const core = load(
      pdf(line(700, 'PAGEONE'), (doc) => {
        doc.graftPage(-1, open(pdf(line(700, 'DELETEDSECRET'))), 0);
        const tag = doc.newDictionary();
        tag.put('S', doc.newName('P'));
        tag.put('Pg', doc.findPage(1));
        tag.put('ActualText', doc.newString('TAGSECRET'));
        const tree = doc.newDictionary();
        tree.put('K', doc.addObject(tag));
        doc.getTrailer().get('Root').put('StructTreeRoot', doc.addObject(tree));
      })
    );
    expect(raw(core.deletePage(1).bytes)).not.toMatch(/DELETEDSECRET|TAGSECRET/);
  });

  it('scrubs attachments and metadata wherever they hang, and flattens form fields onto the page', () => {
    const bytes = pdf(line(700, 'x'), (doc, page) => {
      const file = doc.addEmbeddedFile('a.xml', 'text/xml', new mupdf.Buffer('FILESECRET'), new Date(), new Date(), false);
      const list = doc.newArray();
      list.push(file);
      doc.getTrailer().get('Root').put('AF', list);
      const type = doc.newDictionary();
      type.put('Type', doc.newName('Metadata'));
      type.put('Subtype', doc.newName('XML'));
      page.put('Metadata', doc.addStream('XMPSECRET', type));
      const piece = doc.newDictionary();
      piece.put('App', doc.newString('PIECESECRET'));
      page.put('PieceInfo', piece);
      // A resource that happens to share a name with a key that is scrubbed.
      page.get('Resources').get('Font').put('AA', page.get('Resources').get('Font').get('F1'));
    });
    const core = load(bytes);
    expect(core.getSummary().metadata.embeddedFileCount).toBe(1);
    const result = core.scrubMetadata(DEFAULT_SANITIZE_OPTIONS);
    expect(raw(result.bytes)).not.toMatch(/FILESECRET|XMPSECRET|PIECESECRET/);
    expect(core.extractPageText(0)).toContain('x');
    expect(open(result.bytes).findPage(0).getInheritable('Resources').get('Font').get('AA').isNull()).toBe(false);
  });

  it('opens a locked PDF only with its password, and keeps it unlocked through later changes', () => {
    const plain = open(pdf(line(700, 'Behind the lock')));
    const locked = new Uint8Array(plain.saveToBuffer('encrypt=aes-256,user-password=right,owner-password=other').asUint8Array());
    const core = load(pdf(line(700, 'Already open')));
    for (const wrong of [undefined, 'nope']) {
      expect(() => core.loadBytes(locked, wrong)).toThrow(PasswordError);
      expect(core.extractPageText(0)).toContain('Already open');
    }
    core.loadBytes(locked, 'right');
    expect(core.extractPageText(0)).toContain('Behind the lock');
    expect(open(core.getBytes()).needsPassword()).toBe(false);
    expect(open(core.rotatePage(0, 90).bytes).needsPassword()).toBe(false);
  });

  it('gives links and bookmarks their places, and leaves out links that a reader should not follow', () => {
    const doc = open(pdf(line(700, 'one')));
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, doc.newDictionary(), ''));
    const place = doc.formatLinkURI({ type: 'XYZ', chapter: 0, page: 1, x: 0, y: 300, width: 0, height: 0, zoom: 0 });
    const page = doc.loadPage(0);
    page.createLink([10, 20, 110, 40], 'https://example.com/a');
    page.createLink([10, 50, 110, 70], place);
    page.createLink([10, 80, 110, 100], 'file:///etc/passwd');
    page.createLink([10, 110, 110, 130], 'javascript:alert(1)');
    doc.outlineIterator().insert({ title: 'Second', uri: place, open: false });

    const core = load(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
    const links = core.getPageStructure(0).links;
    expect(links.map((l) => l.href)).toEqual(['https://example.com/a', null]);
    expect(links[0].rect.map(Math.round)).toEqual([10, 20, 110, 40]);
    expect(links[1].target?.pageIndex).toBe(1);
    expect(links[1].target?.y).toBeCloseTo(300, 0);
    const [entry] = core.getSummary().outline;
    expect(entry.title).toBe('Second');
    expect(entry.target?.pageIndex).toBe(1);
  });

  it('searches a range of pages, with match names that stay distinct across ranges', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();
    const how = { regex: false, caseSensitive: false };
    const whole = core.searchDocument('the', how);
    const parts = [...core.searchDocument('the', how, 0, 1), ...core.searchDocument('the', how, 1, 99)];
    expect(whole.length).toBeGreaterThan(1);
    expect(parts).toEqual(whole);
    expect(new Set(parts.map((m) => m.id)).size).toBe(parts.length);
  });

  it('says where each line of text starts, how long it is and which way it runs', () => {
    const core = load(pdf(line(700, 'Level') + ' BT /F1 12 Tf 0 1 -1 0 300 400 Tm (Upwards) Tj ET'));
    const lines = core.getPageStructure(0).lines;
    const level = lines.find((l) => l.text.includes('Level'))!;
    const up = lines.find((l) => l.text.includes('Upwards'))!;
    expect(level.angle).toBe(0);
    expect(level.origin[1]).toBeCloseTo(92, 0);
    expect(level.length).toBeGreaterThan(20);
    expect(up.angle).toBe(-90);
    expect(up.length).toBeGreaterThan(40);
  });
});
