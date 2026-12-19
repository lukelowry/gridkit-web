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
        return bytesOf(response, progress && (n => {
          loaded[i] = n;
          progress(loaded[0]! + loaded[1]!);
        }));
      };
      const [index, data] = await Promise.all([part(path.replace(/\.msgpack$/, '.index.msgpack'), 0), part(path, 1)]);
      return { name: basename(path), index, data };
    },
  };
}

/** What `response` holds, counted as it arrives where `progress` asks: the bytes as read, so a compressed answer counts true. */
async function bytesOf(response: Response, progress?: (received: number) => void): Promise<Blob> {
  if (!response.body) return response.blob();
  let received = 0;
  const stream = progress ? response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      progress(received += chunk.byteLength);
      controller.enqueue(chunk);
    },
  })) : response.body;
  return new Response(stream, { headers: { 'Content-Type': 'application/msgpack' } }).blob();
}

/** The failure a service answered with, as `{ code, message }`, else one naming its status. */
async function failureOf(response: Response) {
  const said = await response.json().catch(() => null) as { code?: unknown; message?: unknown } | null;
  return new LibraryError(typeof said?.code === 'string' ? said.code : response.status === 404 ? 'missing' : 'unavailable',
    typeof said?.message === 'string' ? said.message : `The library answered ${response.status}.`);
}
