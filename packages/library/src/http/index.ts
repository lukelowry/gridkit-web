import { LibraryError, type Library } from '../library.js';
import { listingSchema } from './listing.js';

export interface Options { readonly base: string }

/** The library service at `base`, or null where nothing answers there. */
export async function connect({ base }: Options, signal?: AbortSignal): Promise<Library | null> {
  base = base.replace(/\/*$/, '/');
  // Nothing answers where there is no route, nor where a static site answers with its own page.
  const root = await fetch(base, { cache: 'no-store', ...signal && { signal } });
  if (!root.ok && root.status !== 404) throw await failureOf(root);
  if (root.status === 404 || root.headers.get('content-type')?.startsWith('text/html')) {
    void root.body?.cancel();
    return null;
  }
  let first: Awaited<ReturnType<typeof listingOf>> | undefined = await listingOf(root);

  // Each read asks again; one unchanged since is answered from the browser's cache.
  const get = async (path: string, signal?: AbortSignal, headers?: HeadersInit) => {
    const found = await fetch(base + path.split('/').map(encodeURIComponent).join('/'), { cache: 'no-cache', ...signal && { signal }, ...headers && { headers } });
    if (found.status === 412) {
      void found.body?.cancel();
      throw new LibraryError('changed', 'The library file changed during reading.');
    }
    if (!found.ok) throw await failureOf(found);
    return found;
  };
  return {
    async list(folder, signal) {
      signal?.throwIfAborted();
      if (!folder && first) {
        const items = first;
        first = undefined;
        return items;
      }
      return listingOf(await get(folder, signal));
    },
    async read(path, { signal, progress, range, revision } = {}) {
      const headers = new Headers();
      if (range) headers.set('Range', `bytes=${range[0]}-${range[1] - 1}`);
      if (revision?.etag) headers.set('If-Match', revision.etag);
      const found = await get(path, signal, headers);
      if (revision) {
        const etag = found.headers.get('ETag');
        if (!etag || !etag.startsWith('"') || !etag.endsWith('"')) {
          void found.body?.cancel();
          throw new LibraryError('protocol', 'The library did not supply a strong file validator.');
        }
        // Two initial reads may have been in flight before either received its validator.
        if (revision.etag && revision.etag !== etag) {
          void found.body?.cancel();
          throw new LibraryError('changed', 'The library file changed during reading.');
        }
        revision.etag = etag;
      }
      if (range && !servesRange(found, ...range)) {
        void found.body?.cancel();
        throw new LibraryError('protocol', `The library did not serve the requested byte range for ${path}.`);
      }
      const name = path.slice(path.lastIndexOf('/') + 1), type = found.headers.get('Content-Type') ?? '';
      return new File(await bytesOf(found, progress), name, { type });
    },
  };
}

/** The requested half-open interval may end beyond the file. */
function servesRange(response: Response, start: number, end: number) {
  const part = /^bytes (\d+)-(\d+)\/(\d+|\*)$/.exec(response.headers.get('Content-Range') ?? '');
  if (response.status !== 206 || !part) return false;
  const limit = part[3] === '*' ? end : Math.min(end, Number(part[3]));
  return start < limit && Number(part[1]) === start && Number(part[2]) === limit - 1;
}

async function listingOf(response: Response) {
  let value: unknown;
  try { value = await response.json(); }
  catch (error) { if (!(error instanceof SyntaxError)) throw error; }
  const listing = listingSchema.safeParse(value);
  if (!listing.success) throw new LibraryError('protocol', 'The library answered with an invalid listing.');
  return listing.data.map(({ name, is_dir, size }) => ({
    name: is_dir ? name.slice(0, -1) : name, folder: is_dir, size,
  }));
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
