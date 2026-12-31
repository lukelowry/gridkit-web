/** Makes a file into `output` and closes it; on failure, whoever gave `output` aborts it. */
export type Make = (output: WritableStream<Uint8Array>) => Promise<void>;

/** The producer closes its output. Drain it concurrently so writes can apply backpressure. */
export async function generatedBlob(type: 'video/mp4' | 'text/csv' | 'text/plain', make: Make): Promise<Blob> {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const file = new Response(readable, { headers: { 'Content-Type': type } }).blob();
  // A producer can abort its output before it reports the cause. Keep that cause.
  void file.catch(() => {});
  try {
    await make(writable);
    return await file;
  } catch (cause) {
    await writable.abort(cause).catch(() => {});
    throw cause;
  }
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  try { saveLink(url, name); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 60_000); }
}

export function canCopyPng(): boolean {
  return typeof globalThis.navigator?.clipboard?.write === 'function' &&
    typeof ClipboardItem === 'function' &&
    (typeof ClipboardItem.supports !== 'function' || ClipboardItem.supports('image/png'));
}

/** Give the clipboard a promise while the click is active, then start drawing. */
export async function copy(make: () => Promise<Blob>): Promise<void> {
  if (!canCopyPng()) throw new Error('Clipboard unavailable. Use Download.');
  let supply!: (file: Promise<Blob>) => void;
  const file = new Promise<Blob>(resolve => { supply = resolve; });
  void file.catch(() => {});
  const written = navigator.clipboard.write([new ClipboardItem({ 'image/png': file })]);
  supply(Promise.resolve().then(make));
  return written;
}

/** Saves what `href` serves as `name`, as the browser downloads it. */
export function saveLink(href: string, name: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  document.body.append(link);
  try { link.click(); } finally { link.remove(); }
}

/** `name` as any file system takes it. */
export const fileName = (name: string) => (name.trim() || 'untitled').replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_');
