/** The parts of the File System Access API that TypeScript does not describe. Only Chromium browsers have them. */
export interface FileHandle extends FileSystemFileHandle {
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>;
}

interface FileAccessWindow {
  showOpenFilePicker?(options: { multiple: boolean; types: { description: string; accept: Record<string, string[]> }[] }): Promise<FileHandle[]>;
  launchQueue?: { setConsumer(consumer: (params: { files: FileHandle[] }) => void): void };
}

const access = () => window as unknown as FileAccessWindow;

export const canPickFiles = (): boolean => !!access().showOpenFilePicker;

const PICTURES = { 'image/*': ['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.avif', '.gif', '.bmp'] };

/** Asks for PDFs or pictures, in a way that lets a PDF be saved to later. None if none were chosen. */
export async function pickFiles(): Promise<FileHandle[]> {
  try {
    return await access().showOpenFilePicker!({
      multiple: true,
      types: [{ description: 'PDFs and pictures', accept: { 'application/pdf': ['.pdf'], ...PICTURES } }]
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') return [];
    throw err;
  }
}

/** Files that the device opened this app with, once it is installed. */
export function onLaunchedWith(open: (handles: FileHandle[]) => void): void {
  access().launchQueue?.setConsumer(({ files }) => {
    if (files.length > 0) open([...files]);
  });
}

/** The files being dropped, if they can all be saved to. This must be asked for before anything else is waited for. */
export async function droppedHandles(event: DragEvent): Promise<FileHandle[] | null> {
  const items = [...(event.dataTransfer?.items ?? [])].filter((i) => i.kind === 'file') as (DataTransferItem & {
    getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
  })[];
  const handles = await Promise.all(items.map((item) => item.getAsFileSystemHandle?.().catch(() => null)));
  return handles.length > 0 && handles.every((h) => h?.kind === 'file') ? (handles as FileHandle[]) : null;
}
