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
    const rotated = core.turnPages([{ pageIndex: 0, by: 90 }]);
    expect(rotated.summary.pages[0].rotation).toBe(90);

    // Duplicate page 0 -> 4 pages
    const duped = core.duplicatePage(0);
    expect(duped.summary.pageCount).toBe(4);

    // Insert blank page -> 5 pages
    const blanked = core.insertBlankPage(3);
    expect(blanked.summary.pageCount).toBe(5);

    // Delete page 4 -> 4 pages
    const deleted = core.deletePages([4]);
    expect(deleted.summary.pageCount).toBe(4);

    // Extract page 0 and merge it back -> 5 pages
    const extractedBytes = core.extractPages([0]);
    const merged = core.addFiles([{ name: 'one.pdf', kind: 'pdf', bytes: extractedBytes }]);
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
    expect(() => core.addFiles([{ name: 'locked.pdf', kind: 'pdf', bytes: locked }])).toThrow(/password/);
    expect(core.extractPageText(0)).toContain('first');
  });

  it('makes a duplicate that is a page of its own', () => {
    const core = load(pdf(line(700, 'SECRET')));
    core.duplicatePage(0);
    expect(core.turnPages([{ pageIndex: 0, by: 90 }]).summary.pages.map((p) => p.rotation)).toEqual([90, 0]);
    core.turnPages([{ pageIndex: 0, by: -90 }]);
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
    expect(raw(core.deletePages([1]).bytes)).not.toMatch(/DELETEDSECRET|TAGSECRET/);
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
    expect(open(core.turnPages([{ pageIndex: 0, by: 90 }]).bytes).needsPassword()).toBe(false);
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

  /** A form as many programs make it, one name used by a field on each of two pages. */
  function form(): Uint8Array {
    const doc = open(pdf(line(740, 'Form')));
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 0, doc.newDictionary(), ''));
    const fields = doc.newArray();
    const add = (page: number, rect: number[], values: Record<string, unknown>) => {
      const field = doc.addObject({ Type: 'Annot', Subtype: 'Widget', Rect: rect, F: 4 });
      for (const key of ['Type', 'Subtype']) field.put(key, doc.newName(key === 'Type' ? 'Annot' : 'Widget'));
      for (const [key, value] of Object.entries(values)) field.put(key, value as never);
      const obj = doc.findPage(page);
      if (!obj.get('Annots').isArray()) obj.put('Annots', doc.newArray());
      obj.get('Annots').push(field);
      fields.push(field);
    };
    const text = (name: string, extra = {}) => ({ FT: doc.newName('Tx'), T: doc.newString(name), DA: doc.newString('/Helv 11 Tf 0 g'), ...extra });
    add(0, [50, 700, 250, 720], text('who'));
    add(1, [50, 700, 250, 720], text('who'));
    add(0, [50, 660, 250, 680], text('code', { MaxLen: 4 }));
    add(0, [50, 620, 250, 640], text('fixed', { Ff: 1, V: doc.newString('kept') }));
    const list = doc.newArray();
    [['CT', 'Cape Town'], ['DB', 'Durban']].forEach((pair) => {
      const option = doc.newArray();
      pair.forEach((v) => option.push(doc.newString(v)));
      list.push(option);
    });
    add(0, [50, 580, 250, 600], { ...text('city'), FT: doc.newName('Ch'), Ff: 1 << 17, Opt: list });
    const acro = doc.newDictionary();
    acro.put('Fields', fields);
    acro.put('XFA', doc.newString('OLDXFA'));
    doc.getTrailer().get('Root').put('AcroForm', acro);
    return new Uint8Array(doc.saveToBuffer('').asUint8Array());
  }

  it('fills in a form: twins agree, lengths are kept to, and read-only fields are not offered', () => {
    const core = load(form());
    const field = (name: string, page = 0) => core.getSummary().fields.find((f) => f.name === name && f.pageIndex === page)!;
    expect(core.getSummary().fields.map((f) => f.name)).toEqual(['who', 'code', 'city', 'who']);
    core.fillField(0, field('who').index, 'who', 'Ann Example');
    expect(field('who').value).toBe('Ann Example');
    expect(field('who', 1).value).toBe('Ann Example');
    core.fillField(0, field('code').index, 'code', '123456');
    expect(field('code').value).toBe('1234');
    expect(field('city').options).toEqual([{ value: 'CT', label: 'Cape Town' }, { value: 'DB', label: 'Durban' }]);
    const { bytes } = core.fillField(0, field('city').index, 'city', 'DB');
    expect(field('city').value).toBe('DB');
    expect(raw(bytes)).not.toContain('OLDXFA');
    const city = open(bytes).loadPage(0).getWidgets().find((w) => w.getName() === 'city')!;
    const drawn = city.getObject().get('AP').get('N').readStream().asString();
    expect(drawn).toContain('Durban');
    expect(drawn).not.toContain('DB');
    expect(() => core.fillField(0, 0, 'someone else', 'x')).toThrow(/changed/);
    // It is drawn, not only stored: ink inside the box.
    const ink = (c: MuPdfCore) => Array.from({ length: 180 }, (_, i) => pixel(c, 52 + i, 84)).filter(([r]) => r < 128).length;
    expect(ink(core)).toBeGreaterThan(3);
  });

  it('marks up exactly the words chosen, as standard annotations, and changes and deletes them', () => {
    const core = load(pdf(line(700, 'Alpha beta gamma') + line(686, 'Delta')));
    const before = core.getPageStructure(0).lines;
    core.addMarkup('Highlight', [{ pageIndex: 0, line: 0, start: 5, end: 11 }, { pageIndex: 0, line: 1, start: 0, end: 5 }], '#FFD54A');
    core.addComment(0, [600, 100], 'Look here', '#8EBBF0');
    let notes = core.getSummary().notes;
    expect(notes.map((n) => n.type)).toEqual(['Highlight', 'Text']);
    expect(notes[0].areas.length).toBe(2);
    const beta = core.searchDocument('beta', { regex: false, caseSensitive: true })[0].rect;
    expect(notes[0].areas[0][0]).toBeCloseTo(beta[0] + 1.25, 0);
    expect(notes[0].areas[0][2]).toBeCloseTo(beta[2] - 1.25, 0);
    expect(notes[1].rect[2]).toBeLessThanOrEqual(612.5);
    expect(core.getPageStructure(0).lines.map((l) => l.text)).toEqual(before.map((l) => l.text));
    core.changeNote(notes[0], { contents: 'Why?', colorHex: '#8FD694' });
    notes = core.getSummary().notes;
    expect(notes[0]).toMatchObject({ contents: 'Why?', colorHex: '#8FD694' });
    core.changeNote(notes[0], null);
    expect(core.getSummary().notes.map((n) => n.contents)).toEqual(['Look here']);
  });

  it('puts a comment on words, and finds where words selected are so that only they are redacted', () => {
    const core = load(pdf(line(700, 'Alpha beta gamma') + line(686, 'Delta epsilon')));
    const spans = [{ pageIndex: 0, line: 0, start: 6, end: 16 }, { pageIndex: 0, line: 1, start: 0, end: 5 }];
    core.addMarkup('Highlight', spans, '#FFD54A', 'Is this right?');
    expect(core.getSummary().notes).toMatchObject([{ type: 'Highlight', contents: 'Is this right?' }]);
    const found = core.locateSpans(spans);
    expect(found.map((m) => m.text)).toEqual(['beta gamma', 'Delta']);
    core.applyEditsAndRedactions(found.map((m) => region(m.rect, { id: m.id, matchedText: m.text, textRects: m.textRects })), []);
    expect(core.getPageStructure(0).lines.map((l) => l.text.trim())).toEqual(['Alpha', 'epsilon']);
  });

  it('takes out a line whose words were all deleted, and draws nothing in its place', () => {
    const core = load(pdf(line(700, 'Keep this') + line(600, 'Drop this')));
    const { rect } = core.getPageStructure(0).lines[1];
    core.applyEditsAndRedactions([], [
      { id: 'e', pageIndex: 0, kind: 'replace', originalRect: rect, rect, text: '', font: 'Helv', fontSize: 12, colorHex: '#000000', original: true }
    ]);
    expect(core.getPageStructure(0).lines.map((l) => l.text)).toEqual(['Keep this']);
  });

  it('tells pages whose words lie sideways or upside down, and turns them to read across', () => {
    const words = 'Enough words on this line for it to be told which way up it is';
    const at = (matrix: string, text = words) => `BT /F1 12 Tf ${matrix} Tm (${text}) Tj ET\n`;
    const way = (content: string) => load(pdf(content)).findTurned(0, 9);
    expect(way(at('1 0 0 1 60 700'))).toEqual([]);
    expect(way(at('0 -1 1 0 60 700'))).toEqual([{ pageIndex: 0, by: -90 }]);
    expect(way(at('-1 0 0 -1 500 700'))).toEqual([{ pageIndex: 0, by: 180 }]);
    // A page number the other way up does not matter; half the page does, and too few words say nothing.
    const side = at('0 1 -1 0 60 100');
    expect(way(side + at('1 0 0 1 60 700', 'Page 7'))).toEqual([{ pageIndex: 0, by: 90 }]);
    expect(way(side + at('1 0 0 1 60 700'))).toEqual([]);
    expect(way(at('0 1 -1 0 60 100', 'Draft'))).toEqual([]);

    const core = load(pdf(side));
    core.turnPages(core.findTurned(0, 9));
    expect(core.findTurned(0, 9)).toEqual([]);
    expect(core.getSummary().pages[0].width).toBeGreaterThan(core.getSummary().pages[0].height);
    expect(core.getPageStructure(0).lines[0]).toMatchObject({ text: words, angle: 0 });
  });

  it('keeps mark-up through a redaction elsewhere, and takes out the mark-up under one', () => {
    const core = load(pdf(line(700, 'Secret') + line(600, 'Public')));
    core.addMarkup('Highlight', [{ pageIndex: 0, line: 0, start: 0, end: 6 }], '#FFD54A');
    core.addMarkup('Underline', [{ pageIndex: 0, line: 1, start: 0, end: 6 }], '#FFD54A');
    core.applyEditsAndRedactions(find(core, 'Secret'), []);
    expect(core.getSummary().notes.map((n) => n.type)).toEqual(['Underline']);
  });

  it("sets a replacement in the document's own font, though the file lists no letters for it", () => {
    // Times, embedded and used by glyph number, as word processors do.
    const doc = new mupdf.PDFDocument();
    const times = new mupdf.Font('Times-Italic');
    const hex = (t: string) => [...t].map((c) => times.encodeCharacter(c.codePointAt(0)!).toString(16).padStart(4, '0')).join('');
    const fonts = doc.newDictionary();
    fonts.put('T', doc.addFont(times));
    const resources = doc.newDictionary();
    resources.put('Font', fonts);
    const content = `BT /T 14 Tf 60 700 Td <${hex('Old words here')}> Tj ET BT /T 14 Tf 60 650 Td <${hex('gnats')}> Tj ET`;
    doc.insertPage(-1, doc.addPage([0, 0, 612, 792], 90, resources, content));
    const core = load(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
    const old = core.getPageStructure(0).lines.find((l) => l.text.includes('Old'))!;
    expect(core.missingLetters(0, old.rect, 'gold')).toBe('');
    expect(core.missingLetters(0, old.rect, 'Q gold!')).toBe('Q!');

    const edit = (text: string): TextEditItem => ({
      id: 't', pageIndex: 0, kind: 'replace', original: true, originalRect: old.rect, rect: old.rect, text, font: 'TiRo', fontSize: old.fontSize, colorHex: '#000000'
    });
    const bytes = core.getBytes();
    core.applyEditsAndRedactions([], [edit('sold gnats')]);
    const now = core.getPageStructure(0).lines.find((l) => l.text.includes('sold'))!;
    expect(now.text.trim()).toBe('sold gnats');
    expect(now.fontName).toContain('Italic');
    expect(now.origin[0]).toBeCloseTo(old.origin[0], 1);
    expect(now.origin[1]).toBeCloseTo(old.origin[1], 1);
    expect(now.angle).toBe(old.angle);
    expect(core.extractPageText(0)).not.toContain('Old words');

    // A letter it lacks: the look-alike keeps the slope.
    core.loadBytes(bytes);
    core.applyEditsAndRedactions([], [{ ...edit('Quiz!'), shift: [10, 0] }]);
    const other = core.getPageStructure(0).lines.find((l) => l.text.includes('Quiz'))!;
    expect(other.fontName).toMatch(/Italic/);
    expect(other.origin[0]).toBeCloseTo(old.origin[0] + 10, 1);
  });

  it('draws a signature into the page where it was put, on a turned page too, and a scrub leaves it', () => {
    const picture = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 20, 10], true);
    // Left half red, right half see-through.
    const px = picture.getPixels();
    for (let i = 0; i < 200; i++) if (i % 20 < 10) px.set([255, 0, 0, 255], i * 4);
    const image = new Uint8Array(picture.asPNG());
    for (const turn of [0, 1]) {
      const core = load(pdf('0 1 0 rg 0 0 612 792 re f'));
      if (turn) core.turnPages([{ pageIndex: 0, by: 90 }]);
      const { summary } = core.applyEditsAndRedactions([], [], DEFAULT_SANITIZE_OPTIONS, [
        { id: 's', pageIndex: 0, rect: [100, 100, 200, 150], image, url: '' }
      ]);
      expect(summary.notes).toEqual([]);
      expect(pixel(core, 125, 125).slice(0, 3)).toEqual([255, 0, 0]);
      expect(pixel(core, 175, 125).slice(0, 3)).toEqual([0, 255, 0]);
      expect(pixel(core, 95, 125).slice(0, 3)).toEqual([0, 255, 0]);
    }
  });

  it('signs over a field that has a background, and leaves the rest of the form to be filled in', () => {
    const doc = open(form());
    const [who] = doc.loadPage(0).getWidgets();
    const look = doc.newDictionary();
    look.put('BG', [0, 1, 0]);
    who.getObject().put('MK', look);
    who.setTextValue('Ann');
    who.update();
    const core = load(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
    const picture = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 4, 4], false);
    picture.clear(0);
    const image = new Uint8Array(picture.asPNG());
    expect(pixel(core, 205, 82)).toEqual([0, 255, 0]);
    const { summary } = core.applyEditsAndRedactions([], [], undefined, [{ id: 's', pageIndex: 0, rect: [200, 75, 220, 90], image, url: '' }]);
    expect(pixel(core, 205, 82)).toEqual([0, 0, 0]);
    expect(pixel(core, 180, 82)).toEqual([0, 255, 0]);
    expect(summary.fields.map((f) => f.name)).toEqual(['code', 'city', 'who']);
    core.fillField(0, summary.fields[0].index, 'code', '42');
    expect(core.getSummary().fields[0].value).toBe('42');
  });

  it('opens a form whose buttons and boxes lack their usual parts, or that has no list of fields', () => {
    const doc = open(form());
    const bare = doc.addObject({ Rect: [300, 700, 320, 720], Ff: 1 << 15 });
    for (const [key, name] of [['Type', 'Annot'], ['Subtype', 'Widget'], ['FT', 'Btn']]) bare.put(key, doc.newName(name));
    bare.put('T', doc.newString('bare'));
    doc.findPage(0).get('Annots').push(bare);
    doc.getTrailer().get('Root').delete('AcroForm');
    const core = load(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
    const fields = core.getSummary().fields;
    expect(fields.map((f) => f.name)).toContain('bare');
    core.fillField(0, fields[0].index, 'who', 'Ann');
    expect(core.getSummary().fields[0].value).toBe('Ann');
  });

  it('makes a scan searchable, and a redaction of a word found in it takes the picture of that word', () => {
    // A picture of a page: "KEEP SECRET" as black boxes, one for each letter, on white.
    const scan = new mupdf.Pixmap(mupdf.ColorSpace.DeviceRGB, [0, 0, 612, 792], false);
    scan.clear(255);
    const px = scan.getPixels();
    const words = ['KEEP', 'SECRET'].map((text, w) => ({
      letters: [...text].map((ch, i) => ({ ch, x0: 100 + w * 60 + i * 10, x1: 108 + w * 60 + i * 10 }))
    }));
    for (const { x0, x1 } of words.flatMap((w) => w.letters))
      for (let y = 100; y < 112; y++) for (let x = x0; x < x1; x++) px.fill(0, (y * 612 + x) * 3, (y * 612 + x) * 3 + 3);
    for (const turn of [0, 1]) {
      const doc = new mupdf.PDFDocument();
      const pictures = doc.newDictionary();
      pictures.put('P', doc.addImage(new mupdf.Image(new Uint8Array(scan.asPNG()))));
      const resources = doc.newDictionary();
      resources.put('XObject', pictures);
      // Turned, the paper is on its side and the page says to turn it back.
      doc.insertPage(-1, doc.addPage(turn ? [0, 0, 792, 612] : [0, 0, 612, 792], turn * 90, resources, turn ? '0 612 -792 0 792 0 cm /P Do' : '612 0 0 792 0 0 cm /P Do'));
      const core = load(new Uint8Array(doc.saveToBuffer('').asUint8Array()));
      expect(pixel(core, 104, 106)).toEqual([0, 0, 0]);
      expect(core.findPictures(0, 9)).toEqual([0]);
      core.addScanText([{ pageIndex: 0, lines: [{ top: 100, bottom: 112, baseline: [100, 112, 218, 112], words }] }]);
      expect(core.getPageStructure(0).lines.map((l) => l.text.trim())).toEqual(['KEEP SECRET']);
      // Unseen: the page looks as it did.
      expect(pixel(core, 109, 106)).toEqual([255, 255, 255]);
      const marks = find(core, 'SECRET').map((m) => ({ ...m, mode: 'erase' as const }));
      const { verification } = core.applyEditsAndRedactions(marks, []);
      expect(verification.verified).toBe(true);
      expect(core.extractPageText(0).trim()).toBe('KEEP');
      for (const { x0 } of words[0].letters) expect(pixel(core, x0 + 4, 106)).toEqual([0, 0, 0]);
      for (const { x0 } of words[1].letters)
        for (const y of [100, 106, 111]) expect([turn, x0, y, ...pixel(core, x0 + 4, y)]).toEqual([turn, x0, y, 255, 255, 255]);

      // Changing words on a scan takes their picture too, rather than printing over it.
      const [old] = core.getPageStructure(0).lines;
      core.applyEditsAndRedactions([], [
        { id: 'e', pageIndex: 0, kind: 'replace', original: true, originalRect: old.rect, rect: old.rect, text: '.', font: 'Helv', fontSize: 12, colorHex: '#FF0000' }
      ]);
      for (const { x0 } of words[0].letters.slice(1)) expect(pixel(core, x0 + 4, 104)).toEqual([255, 255, 255]);
      expect(core.extractPageText(0).trim()).toBe('.');
    }
  });

  it('deletes several pages at once, and none of what was on them stays', () => {
    const core = new MuPdfCore(mupdf);
    core.loadSampleDocument();
    expect(() => core.deletePages([0, 1, 2])).toThrow(/at least one/);
    const { summary, bytes } = core.deletePages([0, 2]);
    expect(summary.pageCount).toBe(1);
    expect(core.extractPageText(0)).toContain('Schedule A');
    expect(raw(bytes)).not.toContain('Primary Claimant');
  });
});
