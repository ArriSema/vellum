/**
 * The order of pages after one is dragged from one place to another. If it is one of several selected, they all go,
 * and land together where it was dropped.
 */
export function moveTogether(count: number, from: number, to: number, selected: ReadonlySet<number>): number[] {
  const dropped = Array.from({ length: count }, (_, i) => i);
  dropped.splice(to, 0, ...dropped.splice(from, 1));
  if (!selected.has(from) || selected.size < 2) return dropped;
  const stays = (page: number) => !selected.has(page);
  const before = dropped.slice(0, to).filter(stays);
  const after = dropped.slice(to).filter(stays);
  return [...before, ...[...selected].filter((p) => p < count).sort((a, b) => a - b), ...after];
}
