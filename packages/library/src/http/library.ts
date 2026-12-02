import { LibraryError, type Item, type Library } from '../library.js';
import type { ListingEntry, Options } from './index.js';

export async function library({ base }: Options, signal?: AbortSignal): Promise<Library | null> {
  base = base.replace(/\/*$/, '/');
  // Nothing answers where there is no route, nor where a static site answers with its own page.
  const root = await fetch(base, { cache: 'no-store', ...signal && { signal } });
  if (!root.ok && root.status !== 404) throw await failureOf(root);
  void root.body?.cancel();
  if (root.status === 404 || root.headers.get('content-type')?.startsWith('text/html')) return null;

  // Each read asks again; one unchanged since is answered from the browser's cache.
  const get = async (path: string, signal?: AbortSignal) => {
    const found = await fetch(base + path.split('/').map(encodeURIComponent).join('/'), { cache: 'no-cache', ...signal && { signal } });
    if (!found.ok) throw await failureOf(found);
    return found;
  };
  return {
    async list(folder, signal) {
      const listed: unknown = await (await get(folder, signal)).json().catch(() => null);
      if (!isListing(listed)) throw new LibraryError('protocol', 'The library answered with an invalid listing.');
      return listed.filter(item => item.is_dir === item.name.endsWith('/')).map((item): Item => ({
        name: item.is_dir ? item.name.slice(0, -1) : item.name, folder: item.is_dir, size: item.size,
        modified: item.mod_time ? new Date(item.mod_time) : null }));
    },
    async read(path, { signal, progress } = {}) {
      const found = await get(path, signal);
      return new File(await bytesOf(found, progress), path.slice(path.lastIndexOf('/') + 1), { type: 'application/json' });
    },
  };
}

/** What `response` holds, counted as it arrives where `progress` asks: the bytes as read, so a compressed answer counts true. */
async function bytesOf(response: Response, progress?: (received: number) => void): Promise<BlobPart[]> {
  if (!progress || !response.body) return [await response.blob()];
  const parts: Uint8Array<ArrayBuffer>[] = [], reader = response.body.getReader();
  let received = 0;
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    parts.push(next.value);
    progress(received += next.value.byteLength);
  }
  return parts;
}

const isListing = (value: unknown): value is readonly ListingEntry[] => Array.isArray(value) && value.every(item =>
  typeof item?.name === 'string' && Number.isInteger(item.size) && item.size >= 0 && typeof item.is_dir === 'boolean'
  && (item.mod_time === undefined || typeof item.mod_time === 'string'));

/** The failure a service answered with, as `{ code, message }`, else one naming its status. */
async function failureOf(response: Response) {
  const said = await response.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
  return new LibraryError(typeof said?.code === 'string' ? said.code : response.status === 404 ? 'missing' : 'unavailable',
    typeof said?.message === 'string' ? said.message : `The library answered ${response.status}.`);
}
