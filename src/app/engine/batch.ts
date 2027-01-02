import { DocumentSummary, PictureFormat, SourceFile } from './pdf-models';
import { isJpeg } from './jpeg';
import { SideEngine } from './side-engine';
import { kindOf, redrawn, sourceOf } from './source-files';
import { Packed } from './zip';

/** What several files are turned into: a PDF each, pictures of their pages, or smaller PDFs. */
export type BatchTarget = 'pdf' | 'jpg' | 'png' | 'smaller';

export interface BatchChoice {
  target: BatchTarget;
  dpi: number;
}

/** Makes what is wanted of one file, giving each part as soon as it is ready. */
export async function* converted(engine: SideEngine, file: File, { target, dpi }: BatchChoice, says: (doing: string) => void): AsyncGenerator<Packed> {
  const base = file.name.replace(/\.[^.]+$/, '');
  const kind = kindOf(new Uint8Array(await file.slice(0, 1024).arrayBuffer()));
  if (!kind) throw new Error('Not a PDF or a picture');

  if (kind !== 'pdf') {
    says('Reading');
    const source = await sourceOf(file, (bytes) => engine.ask<Uint8Array>({ type: 'heicToJpeg', bytes }));
    if (target === 'jpg' || target === 'png') {
      yield { name: `${base}.${target}`, bytes: await asPicture(source, target) };
      return;
    }
    const { bytes } = await engine.ask<{ bytes: Uint8Array }>({ type: 'combineFiles', files: [source] });
    yield { name: `${base}.pdf`, bytes: target === 'smaller' ? await smaller(engine, bytes, says) : bytes };
    return;
  }

  if (target === 'pdf') throw new Error('Already a PDF');
  says('Reading');
  const { summary, bytes } = await engine
    .ask<{ summary: DocumentSummary; bytes: Uint8Array }>({ type: 'loadBytes', bytes: new Uint8Array(await file.arrayBuffer()) })
    .catch((err: Error & { code?: string }) => {
      throw err.code === 'password' ? new Error('Needs a password: open it on its own') : err;
    });
  if (target === 'smaller') {
    yield { name: `${base}-smaller.pdf`, bytes: await smaller(engine, bytes, says) };
    return;
  }
  const digits = String(summary.pageCount).length;
  for (let pageIndex = 0; pageIndex < summary.pageCount; pageIndex++) {
    says(`Page ${pageIndex + 1} of ${summary.pageCount}`);
    const picture = await engine.ask<Uint8Array>({ type: 'renderPicture', pageIndex, dpi, format: target });
    // The pages of one file stay together.
    yield { name: summary.pageCount === 1 ? `${base}.${target}` : `${base}/${base}-page-${String(pageIndex + 1).padStart(digits, '0')}.${target}`, bytes: picture };
  }
}

function smaller(engine: SideEngine, bytes: Uint8Array, says: (doing: string) => void): Promise<Uint8Array> {
  return engine.ask<Uint8Array>({ type: 'compress', bytes, level: 'good' }, (part) => says(`${Math.round(part * 100)}%`));
}

async function asPicture(source: SourceFile, format: PictureFormat): Promise<Uint8Array> {
  if (isJpeg(source.bytes) === (format === 'jpg')) return source.bytes;
  return redrawn(new Blob([new Uint8Array(source.bytes)]), format);
}
