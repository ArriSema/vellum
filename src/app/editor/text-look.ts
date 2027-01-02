import { PageTextLine, PdfFontFamily, PdfRect, TextEditItem, TextLook } from '../engine/pdf-models';

/** How far apart lines are set, in sizes: as the engine draws them. */
const LEADING = 1.2;

// Cut to the same widths as the PDF fonts they stand for.
const FAMILIES: Record<PdfFontFamily, string> = {
  Helv: 'Helvetica, Arial, sans-serif',
  TiRo: '"Times New Roman", Times, serif',
  Cour: '"Courier New", Courier, monospace'
};

let pen: CanvasRenderingContext2D | null = null;

/** Measured large, where the browser does not round. */
function measured(font: string, text: string): TextMetrics | null {
  pen ??= document.createElement('canvas').getContext('2d');
  if (!pen) return null;
  pen.font = font;
  return pen.measureText(text);
}

type Styled = Pick<TextEditItem, 'kind' | 'font' | 'fontSize' | 'original' | 'look' | 'missing'>;

function fontOf(item: Styled, size: string): string {
  const look = item.original ? item.look : undefined;
  const own = look?.family && !item.missing ? `"${look.family}", ` : '';
  return `${look?.slanted ? 'italic ' : ''}${look?.bold ? 'bold ' : ''}${size} ${own}${FAMILIES[item.font]}`;
}

const stretchOf = (item: Styled) => (item.original && !item.missing ? (item.look?.stretch ?? 1) : 1);

/** Which of the PDF's own fonts is most like a line's. */
export function familyLike(fontName: string): PdfFontFamily {
  if (/cour|mono|consol/i.test(fontName)) return 'Cour';
  return /time|serif|roman|georgia|garamond|minion|cambria|cmr/i.test(fontName) && !/sans/i.test(fontName) ? 'TiRo' : 'Helv';
}

/** What to copy from a line so that words typed over it look as it does. */
export function lookOf(line: PageTextLine, rect: PdfRect, backing: string): TextLook {
  const look: TextLook = {
    stand: [line.origin[0] - rect[0], line.origin[1] - rect[1]],
    angle: line.angle,
    // Without the tag of an embedded part of a font, and its style. Used if the device happens to have it.
    family: line.fontName.replace(/^[A-Z]{6}\+/, '').replace(/[-,].*$/, '').replace(/(PS)?MT$/, '').replace(/["\\;]/g, ''),
    bold: /bold|black|heavy|semi|demi/i.test(line.fontName),
    slanted: /ital|obli/i.test(line.fontName),
    stretch: 1,
    backing
  };
  const item: Styled = { kind: 'replace', font: familyLike(line.fontName), fontSize: line.fontSize, original: true, look };
  const natural = ((measured(fontOf(item, '100px'), line.text)?.width ?? 0) * line.fontSize) / 100;
  if (natural > 0 && line.length > 0) look.stretch = line.length / natural;
  return look;
}

/** The style that puts an edit's words where, and as, the engine will draw them. */
export function textStyle(item: Styled & { colorHex: string }, rect: PdfRect, pageWidth: number, zoom: number): string {
  const size = item.fontSize;
  const [dx, dy] = item.look?.stand ?? [0, size * 0.8];
  const angle = item.look?.angle ?? 0;
  const stretch = stretchOf(item);
  const m = measured(fontOf(item, '100px'), 'x');
  const [up, down] = m ? [m.fontBoundingBoxAscent / 100, m.fontBoundingBoxDescent / 100] : [0.9, 0.2];
  const baseline = ((LEADING - up - down) / 2 + up) * size;
  const x = rect[0] + dx;
  // Words too long for the page wrap, unless they run at an angle.
  const room = angle === 0 ? `max-width:${(Math.max(size * 4, pageWidth - x - 8) * zoom) / stretch}px;` : '';
  return (
    `left:${x * zoom}px;top:${(rect[1] + dy - baseline) * zoom}px;${room}color:${item.colorHex};` +
    `font:${fontOf(item, `${size * zoom}px/${LEADING}`)};` +
    `transform-origin:0 ${baseline * zoom}px;transform:rotate(${angle}deg) scaleX(${stretch})`
  );
}

/** Which letter of a line is at a point of the page. */
export function letterAt(item: Styled & { text: string }, rect: PdfRect, at: [number, number]): number {
  const [dx, dy] = item.look?.stand ?? [0, 0];
  const turn = ((item.look?.angle ?? 0) * Math.PI) / 180;
  const along = (at[0] - rect[0] - dx) * Math.cos(turn) + (at[1] - rect[1] - dy) * Math.sin(turn);
  const font = fontOf(item, '100px');
  const upTo = (n: number) => ((measured(font, item.text.slice(0, n))?.width ?? 0) * item.fontSize * stretchOf(item)) / 100;
  let n = 0;
  while (n < item.text.length && (upTo(n) + upTo(n + 1)) / 2 < along) n++;
  return n;
}

/** The commonest colour round the edge of an area of a page's picture: what the words there stand on. */
export function colourBehind(image: HTMLImageElement | null, area: PdfRect, page: { width: number; height: number }): string {
  const white = '#ffffff';
  if (!image?.complete || !image.naturalWidth) return white;
  const sx = image.naturalWidth / page.width;
  const sy = image.naturalHeight / page.height;
  const width = Math.max(2, Math.round((area[2] - area[0]) * sx));
  const height = Math.max(2, Math.round((area[3] - area[1]) * sy));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return white;
  ctx.fillStyle = white;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(image, -Math.round(area[0] * sx), -Math.round(area[1] * sy));
  const { data } = ctx.getImageData(0, 0, width, height);
  const counts = new Map<string, number>();
  let best = white;
  const count = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const colour = `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`;
    const n = (counts.get(colour) ?? 0) + 1;
    counts.set(colour, n);
    if (n > (counts.get(best) ?? 0)) best = colour;
  };
  for (let x = 0; x < width; x++) for (const y of [0, height - 1]) count(x, y);
  for (let y = 0; y < height; y++) for (const x of [0, width - 1]) count(x, y);
  return best;
}
