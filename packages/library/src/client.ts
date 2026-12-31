import { catalog } from './catalog.ts';
import { LibraryError, type Library, type Reading } from './library.ts';

/** The library served at `base`. */
export function createLibrary(base: URL): Library {
  const root = base.href.replace(/\/*$/, '/');
  async function get(path: string, signal?: AbortSignal) {
    const url = root + path.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(url, { cache: 'no-cache', ...signal && { signal } });
    if (!response.ok) throw await failureOf(response);
    if (response.headers.get('content-type')?.startsWith('text/html')) {
      void response.body?.cancel();
      throw new LibraryError('protocol', 'Expected library data.');
    }
    return response;
  }
  const read = async (path: string, { signal, progress }: Reading = {}) =>
    new File(await chunksOf(await get(path, signal), progress), path.slice(path.lastIndexOf('/') + 1), { type: 'application/msgpack' });
  return {
    async list(signal) {
      const response = await get('index.json', signal);
      try { return catalog(await response.json(), read); }
      catch (error) {
        if (error instanceof SyntaxError) throw new LibraryError('protocol', 'Invalid library index.');
        throw error;
      }
    },
  };
}

/**
 * What `response` holds, counted as it arrives where `progress` asks: the bytes as read, so a compressed answer counts true.
 * The chunks are read here, as quickly as the browser reads them itself; piped through a transform they take twice as long.
 */
async function chunksOf(response: Response, progress?: (received: number) => void): Promise<BlobPart[]> {
  if (!response.body || !progress) return [await response.blob()];
  const reader = response.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return chunks;
    chunks.push(value);
    progress(received += value.byteLength);
  }
}

/** The failure a service answered with, as `{ code, message }`, else one naming its status. */
async function failureOf(response: Response) {
  const said = await response.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
  return new LibraryError(typeof said?.code === 'string' ? said.code : response.status === 404 ? 'missing' : 'unavailable',
    typeof said?.message === 'string' ? said.message : `The library answered ${response.status}.`);
}
