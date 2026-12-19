import { catalog } from './catalog.ts';
import { LibraryError, type Library } from './library.ts';
import { basename, libraryFile } from './paths.ts';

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
  return {
    async list(signal) {
      const response = await get('index.json', signal);
      try { return catalog(await response.json()); }
      catch (error) {
        if (error instanceof SyntaxError) throw new LibraryError('protocol', 'Invalid library index.');
        throw error;
      }
    },
    async read(path, { signal, progress } = {}) {
      if (!libraryFile(path)) throw new LibraryError('invalid', 'Invalid library path.');
      const loaded = [0, 0];
      const part = async (name: string, i: number) => {
        const response = await get(name, signal);
        const parts = await bytesOf(response, progress && (n => {
          loaded[i] = n;
          progress(loaded[0]! + loaded[1]!);
        }));
        return new Blob(parts);
      };
      const [index, data] = await Promise.all([part(path.replace(/\.msgpack$/, '.index.msgpack'), 0), part(path, 1)]);
      // Same portable MessagePack pair as gconnect compile, assembled without copying either file.
      const prefix = new Uint8Array([0x92, 0xc6, 0, 0, 0, 0]);
      const payload = new Uint8Array([0xc6, 0, 0, 0, 0]);
      new DataView(prefix.buffer).setUint32(2, index.size);
      new DataView(payload.buffer).setUint32(1, data.size);
      return new File([prefix, index, payload, data], basename(path), { type: 'application/msgpack' });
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

/** The failure a service answered with, as `{ code, message }`, else one naming its status. */
async function failureOf(response: Response) {
  const said = await response.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
  return new LibraryError(typeof said?.code === 'string' ? said.code : response.status === 404 ? 'missing' : 'unavailable',
    typeof said?.message === 'string' ? said.message : `The library answered ${response.status}.`);
}
