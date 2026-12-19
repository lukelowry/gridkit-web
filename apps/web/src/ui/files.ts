import type { Make } from 'workspace';

declare global {
  interface Window {
    /** Chromium's save picker, through which a page writes the file the user chooses. */
    showSaveFilePicker?(options: { suggestedName: string; types?: { accept: Record<string, string[]> }[] }): Promise<FileSystemFileHandle>;
  }
}

/** The files the UI makes, by extension. */
const types = { msgpack: 'application/msgpack', json: 'application/json', csv: 'text/csv', log: 'text/plain', png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4' } as const;
/** A file's name, ending in an extension the UI makes. */
export type FileName = `${string}.${keyof typeof types}`;

/** Writes `bytes` to `output` as the whole file. */
export async function write(output: WritableStream<Uint8Array>, bytes: Uint8Array) {
  const writer = output.getWriter();
  try { await writer.write(bytes); await writer.close(); } finally { writer.releaseLock(); }
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  saveLink(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Only large generated files need direct access to a destination. */
export async function save(name: string, make: Make): Promise<boolean> {
  const output = await destination(name);
  if (!output) return false;
  try { await make(output); }
  catch (cause) {
    await output.abort(cause).catch(() => {});
    if (cause instanceof DOMException) throw new Error('Could not save the file. Choose another location.');
    throw cause;
  }
  return true;
}

export function canCopyPng(): boolean {
  return typeof globalThis.navigator?.clipboard?.write === 'function' &&
    typeof ClipboardItem === 'function' &&
    (typeof ClipboardItem.supports !== 'function' || ClipboardItem.supports(types.png));
}

/** Copies the PNG `make` makes to the clipboard, which takes it while it is still being made. Call it from the click that asks. */
export async function copy(make: Make): Promise<void> {
  if (!canCopyPng()) throw new Error('Clipboard unavailable. Save the image instead.');
  const { output, file } = held(types.png);
  // A denied write may never consume its promised image.
  void file.catch(() => {});
  const written = navigator.clipboard.write([new ClipboardItem({ [types.png]: file })]);
  void Promise.resolve().then(() => make(output)).catch(cause => output.abort(cause).catch(() => {}));
  return written;
}

/** Where a save writes: the file the user chooses, else a download once the file is whole; `null` once they cancel. */
async function destination(name: string): Promise<WritableStream<Uint8Array> | null> {
  const extension = name.split('.').at(-1)!.toLowerCase();
  const type = Object.hasOwn(types, extension) ? types[extension as keyof typeof types] : undefined;
  const large = extension === 'csv' || extension === 'mp4';
  if (large && window.showSaveFilePicker) {
    let file: FileSystemFileHandle;
    try {
      file = await window.showSaveFilePicker({ suggestedName: name, ...(type && { types: [{ accept: { [type]: [`.${extension}`] } }] }) });
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === 'AbortError') return null;
      throw new Error('Could not open the save dialog. Try again.');
    }
    try { return await file.createWritable(); }
    catch { throw new Error('Cannot write here. Choose another location.'); }
  }
  const { output, file } = held(type ?? 'application/octet-stream', large ? 128 * 1024 * 1024 : Infinity);
  void file.then(blob => downloadBlob(name, blob), () => {});
  return output;
}

/** A stream that holds what is written, and the file it makes once closed: what downloads, the clipboard, and previews take. */
export function held(type: string, limit = Infinity) {
  let size = 0;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let made!: (file: Blob) => void, failed!: (cause: unknown) => void;
  const file = new Promise<Blob>((resolve, reject) => { made = resolve; failed = reject; });
  // A writer hands its chunks over; this page shares no memory, so each is an ArrayBuffer's.
  const output = new WritableStream<Uint8Array>({ write: chunk => {
      size += chunk.byteLength;
      if (size > limit) {
        const error = new Error('This export is too large for this browser. Choose a shorter duration.');
        failed(error);
        throw error;
      }
      parts.push(chunk as Uint8Array<ArrayBuffer>);
    },
    close: () => made(new Blob(parts, { type })), abort: failed });
  return { output, file };
}

/** Saves what `href` serves as `name`, as the browser downloads it. */
export function saveLink(href: string, name: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.append(link);
  try { link.click(); } finally { link.remove(); }
}
