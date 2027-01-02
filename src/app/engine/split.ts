import { OutlineEntry } from './pdf-models';

/** One of the files a document is split into. */
export interface Part {
  name: string;
  pages: number[];
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const named = (pages: number[]): Part => {
  const [first, last] = [pages[0] + 1, pages[pages.length - 1] + 1];
  return { name: first === last ? `page ${first}` : `pages ${first}-${last}`, pages };
};

export function everyFew(size: number, count: number): Part[] {
  const step = Math.max(1, Math.floor(size) || 1);
  return range(0, Math.ceil(count / step) - 1).map((i) => named(range(i * step, Math.min(count, (i + 1) * step) - 1)));
}

/** Reads what was typed, such as "1-3, 4, 9-": a file for each. Or says what is wrong with it. */
export function byRanges(typed: string, count: number): Part[] | string {
  const parts: Part[] = [];
  for (const piece of typed.split(/[,;]/).map((p) => p.trim()).filter(Boolean)) {
    const match = /^(\d+)?\s*([-\u2013])?\s*(\d+)?$/.exec(piece);
    if (!match || (!match[1] && !match[3])) return `"${piece}" is not a page or a range of pages.`;
    const from = match[1] ? +match[1] : 1;
    const to = match[2] ? (match[3] ? +match[3] : count) : from;
    if (from < 1 || to > count || from > count) return `There are only ${count} pages.`;
    if (from > to) return `"${piece}" runs backwards.`;
    parts.push(named(range(from - 1, to - 1)));
  }
  return parts;
}

/** A file for each bookmark at the top, and one for what comes before the first. */
export function atBookmarks(outline: OutlineEntry[], count: number): Part[] {
  const starts: { page: number; title: string }[] = [];
  for (const { target, title } of [...outline].sort((a, b) => (a.target?.pageIndex ?? 0) - (b.target?.pageIndex ?? 0))) {
    // Two on one page are one file, called after the first.
    if (target && starts.at(-1)?.page !== target.pageIndex) starts.push({ page: target.pageIndex, title });
  }
  if (starts.length === 0) return [];
  if (starts[0].page > 0) starts.unshift({ page: 0, title: 'Start' });
  return starts.map(({ page, title }, i) => ({ name: fileSafe(title), pages: range(page, (starts[i + 1]?.page ?? count) - 1) }));
}

/** Without what a file's name cannot have. */
export function fileSafe(title: string): string {
  // eslint-disable-next-line no-control-regex
  return title.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '') || 'Untitled';
}
