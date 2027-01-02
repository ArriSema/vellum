import { describe, expect, it } from 'vitest';
import * as mupdf from 'mupdf';
import { MuPdfCore } from './mupdf-core';
import { PdfRect } from './pdf-models';
import { rotateRect } from './rotate-rect';

describe('rotateRect', () => {
  it.each([90, -90, 180] as const)('puts a mark where MuPDF puts the words it was on, turning by %i', (delta) => {
    const core = new MuPdfCore(mupdf);
    const { summary } = core.loadSampleDocument();
    const find = () => core.searchDocument('8804195124083', { regex: false, caseSensitive: false })[0].rect;
    const turned: PdfRect = rotateRect(find(), delta, summary.pages[0].width, summary.pages[0].height);
    core.turnPages([{ pageIndex: 0, by: delta }]);
    find().forEach((v, i) => expect(v).toBeCloseTo(turned[i], 1));
  });
});
