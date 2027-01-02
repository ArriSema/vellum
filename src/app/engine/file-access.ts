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
export function onLaunchedWith(open: (handle: FileHandle) => void): void {
  access().launchQueue?.setConsumer(({ files }) => {
    if (files[0]) open(files[0]);
  });
}

/** The file being dropped, if it can be saved to. This must be asked for before anything else is waited for. */
export async function droppedHandle(event: DragEvent): Promise<FileHandle | null> {
  const item = event.dataTransfer?.items?.[0] as (DataTransferItem & { getAsFileSystemHandle?(): Promise<FileSystemHandle | null> }) | undefined;
  const handle = await item?.getAsFileSystemHandle?.().catch(() => null);
  return handle?.kind === 'file' ? (handle as FileHandle) : null;
}
