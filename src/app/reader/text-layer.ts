import { PageTextLine, TextSpan } from '../engine/pdf-models';

/** How far down its box a letter's baseline lies when the line is as high as the letters: close enough in every font. */
const BASELINE = 0.8;

let pen: CanvasRenderingContext2D | null = null;

function family(fontName: string): string {
  if (/cour|mono|consol/i.test(fontName)) return 'monospace';
  return /times|serif|roman|georgia|garamond|minion|cambria|cmr/i.test(fontName) && !/sans/i.test(fontName) ? 'serif' : 'sans-serif';
}

/**
 * Lays the page's words, unseen, over its picture, for the browser to select and copy. They are set in points, and the
 * layer is scaled as a whole. Each line is stretched to the length it has on the page, whatever font stands in for its own.
 */
export function fillTextLayer(host: HTMLElement, lines: readonly PageTextLine[]): void {
  pen ??= document.createElement('canvas').getContext('2d');
  const nodes = lines.flatMap((line, index) => {
    const el = document.createElement('div');
    el.className = 'vl-text-line';
    el.textContent = line.text;
    el.dataset['line'] = String(index);
    const size = line.fontSize;
    const font = family(line.fontName);
    let stretch = 1;
    if (pen) {
      // Measured large, where the browser does not round.
      pen.font = `100px ${font}`;
      const natural = (pen.measureText(line.text).width * size) / 100;
      if (natural > 0 && line.length > 0) stretch = line.length / natural;
    }
    el.style.cssText =
      `left:${line.origin[0]}px;top:${line.origin[1] - size * BASELINE}px;font:${size}px/1 ${font};` +
      `transform-origin:0 ${size * BASELINE}px;transform:rotate(${line.angle}deg) scaleX(${stretch})`;
    // Unseen too, but copied: without it the lines would run together.
    return [el, document.createElement('br')];
  });
  const end = document.createElement('div');
  end.className = 'vl-text-end';
  host.replaceChildren(...nodes, end);
}

/** The letters selected, as places in the lines of the pages they are on. */
export function selectedSpans(scroller: HTMLElement): TextSpan[] {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return [];
  const range = selection.getRangeAt(0);
  if (!range.intersectsNode(scroller)) return [];
  return Array.from(scroller.querySelectorAll<HTMLElement>('.vl-text-line')).flatMap((line) => {
    const text = line.firstChild;
    if (!text || !range.intersectsNode(line)) return [];
    const start = range.startContainer === text ? range.startOffset : range.comparePoint(text, 0) < 0 ? Infinity : 0;
    const length = line.textContent!.length;
    const end = range.endContainer === text ? range.endOffset : range.comparePoint(text, length) > 0 ? 0 : length;
    if (start >= end) return [];
    const page = line.closest<HTMLElement>('[data-page]')!;
    return [{ pageIndex: Number(page.dataset['page']), line: Number(line.dataset['line']), start, end }];
  });
}

/**
 * Keeps a selection from leaping. The lines are placed freely, so when the pointer is between two of them the browser
 * would select to the end of the page. While a selection is dragged, an empty sheet that cannot be selected is kept
 * right after the line it has reached (or before, when dragging up), and takes the pointer in the gaps.
 * Returns how to stop.
 */
export function steadySelection(scroller: HTMLElement): () => void {
  let dragging = false;
  let previous: Range | null = null;

  const layers = () => scroller.querySelectorAll<HTMLElement>('.vl-text-layer');
  const down = (event: PointerEvent) => {
    if (event.button !== 0 || !(event.target as Element).closest('.vl-text-layer')) return;
    dragging = true;
    previous = null;
    layers().forEach((layer) => layer.classList.add('vl-text-layer--selecting'));
  };
  const up = () => {
    if (!dragging) return;
    dragging = false;
    layers().forEach((layer) => {
      layer.classList.remove('vl-text-layer--selecting');
      const end = layer.querySelector('.vl-text-end');
      if (end) layer.append(end);
    });
  };
  const change = () => {
    const selection = document.getSelection();
    if (!dragging || !selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(0);
    const upwards =
      previous !== null &&
      (range.compareBoundaryPoints(Range.END_TO_END, previous) === 0 || range.compareBoundaryPoints(Range.START_TO_END, previous) === 0);
    previous = range.cloneRange();
    const node = upwards ? range.startContainer : range.endContainer;
    let line = (node instanceof Element ? node : node.parentElement)?.closest('.vl-text-line') ?? null;
    // Reached, but nothing of it taken yet: the line before is the last one.
    if (!upwards && range.endOffset === 0) {
      do line = line?.previousElementSibling ?? null;
      while (line && !line.classList.contains('vl-text-line'));
    }
    const layer = line?.closest('.vl-text-layer');
    const end = layer?.querySelector('.vl-text-end');
    if (!line || !end) return;
    layer!.classList.add('vl-text-layer--selecting');
    if (upwards) line.before(end);
    else line.after(end);
  };

  scroller.addEventListener('pointerdown', down);
  document.addEventListener('pointerup', up);
  document.addEventListener('pointercancel', up);
  document.addEventListener('selectionchange', change);
  return () => {
    scroller.removeEventListener('pointerdown', down);
    document.removeEventListener('pointerup', up);
    document.removeEventListener('pointercancel', up);
    document.removeEventListener('selectionchange', change);
  };
}
