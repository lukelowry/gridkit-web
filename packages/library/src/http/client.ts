import { basename, LibraryError, type Library } from '../library.ts';
import { inventorySchema } from '../inventory.ts';
import { inventoryFile, libraryPath } from '../paths.ts';

/** Encode each filename once, preserving nested folders and relative service URLs. */
export function libraryFileUrl(base: URL | string, path: string) {
  return String(base).replace(/\/*$/, '/') + path.split('/').map(encodeURIComponent).join('/');
}

/** The library service at `base`, or null where nothing answers there. */
export async function openLibrary(base: URL | string, signal?: AbortSignal): Promise<Library | null> {
  // Nothing answers where there is no route, nor where a static site answers with its own page.
  const root = await fetch(libraryFileUrl(base, inventoryFile), { cache: 'no-store', ...signal && { signal } });
  if (!root.ok && root.status !== 404) throw await failureOf(root);
  if (root.status === 404 || root.headers.get('content-type')?.startsWith('text/html')) {
    void root.body?.cancel();
    return null;
  }
  const inventory = await inventoryOfResponse(root);

  // Each read asks again; one unchanged since is answered from the browser's cache.
  const get = async (path: string, signal?: AbortSignal) => {
    const found = await fetch(libraryFileUrl(base, path), { cache: 'no-cache', ...signal && { signal } });
    if (!found.ok) throw await failureOf(found);
    return found;
  };
  return {
    inventory,
    refresh: async signal => inventoryOfResponse(await get(inventoryFile, signal)),
    async read(path, { signal, progress } = {}) {
      if (!libraryPath(path)) throw new LibraryError('invalid', 'Invalid library path.');
      const found = await get(path, signal);
      return new File(await bytesOf(found, progress), basename(path), { type: found.headers.get('Content-Type') ?? '' });
    },
  };
}

async function inventoryOfResponse(response: Response) {
  let value: unknown;
  try { value = await response.json(); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  const inventory = inventorySchema.safeParse(value);
  if (!inventory.success) throw new LibraryError('protocol', 'The library answered with an invalid inventory.');
  return inventory.data;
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

/** The failure a service answered with, as `{ code, message }`, else one naming its status. */
async function failureOf(response: Response) {
  const said = await response.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
  return new LibraryError(typeof said?.code === 'string' ? said.code : response.status === 404 ? 'missing' : 'unavailable',
    typeof said?.message === 'string' ? said.message : `The library answered ${response.status}.`);
}
