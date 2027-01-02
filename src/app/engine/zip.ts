/** A file to go in a ZIP. */
export interface Packed {
  name: string;
  bytes: Uint8Array;
}

/** Packs files as they are made, one at a time, so that they are never all in memory at once. */
export async function zipOf(files: AsyncIterable<Packed>): Promise<Blob> {
  const { Zip, ZipPassThrough } = await import('fflate');
  const parts: Blob[] = [];
  let failed: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) failed = err;
    // Handed to the browser as it comes, which can keep it on disk.
    else parts.push(new Blob([new Uint8Array(chunk)]));
  });
  for await (const { name, bytes } of files) {
    // Pictures and PDFs are squeezed already.
    const entry = new ZipPassThrough(name);
    zip.add(entry);
    entry.push(bytes, true);
    if (failed) throw failed;
  }
  zip.end();
  if (failed) throw failed;
  return new Blob(parts);
}

/** Gives names out so that no two are the same, in any case of letters: "a", "a 2", "a 3". */
export function freshNames(): (name: string) => string {
  const used = new Set<string>();
  return (name) => {
    const dot = name.lastIndexOf('.');
    const [base, ending] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    let free = name;
    for (let n = 2; used.has(free.toLowerCase()); n++) free = `${base} ${n}${ending}`;
    used.add(free.toLowerCase());
    return free;
  };
}

export function download(content: Uint8Array | Blob, filename: string, type = 'application/pdf'): void {
  const blob = new Blob([content instanceof Blob ? content : new Uint8Array(content)], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
