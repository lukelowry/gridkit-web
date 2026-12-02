/**
 * The library on Cloudflare: the files in an R2 bucket, answered as the library image answers with its folder. GET <folder>/
 * lists a folder as JSON (name, size, mod_time, is_dir) and GET <path> is a file. Upload files to the bucket to change it.
 * Any page may read it: the UI asks it directly, wherever the UI is hosted.
 */
import type { ListingEntry } from '@gridkit/library/http';

interface LibraryObject {
  readonly httpEtag: string;
  readonly uploaded: Date;
  readonly size: number;
  readonly httpMetadata?: { readonly contentType?: string };
  readonly body?: ReadableStream;
}

/** What this Worker uses of its R2 binding. */
export interface Bucket {
  list(options: { prefix: string; delimiter: string; cursor?: string }): Promise<{
    readonly objects: readonly { readonly key: string; readonly size: number; readonly uploaded: Date }[];
    readonly delimitedPrefixes: readonly string[];
    readonly truncated: boolean;
    readonly cursor?: string;
  }>;
  /** A file, without its body where `onlyIf`'s preconditions fail; null where there is none. */
  get(key: string, options: { onlyIf: Headers }): Promise<LibraryObject | null>;
}
export interface Env { readonly LIBRARY: Bucket }

const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*' };
const failure = (code: string, message: string, status: number, more: Record<string, string> = {}) =>
  Response.json({ code, message }, { status, headers: { ...headers, ...more } });

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/health') return new Response(null, { status: 204 });
    if (request.method !== 'GET' && request.method !== 'HEAD') return failure('read-only', 'The library is read-only.', 405, { Allow: 'GET, HEAD' });
    let key: string;
    try { key = decodeURIComponent(pathname.slice(1)); } catch { return failure('invalid', 'Invalid path.', 400); }
    if (key === '' || key.endsWith('/')) {
      const entries = await listing(env.LIBRARY, key);
      return key && !entries.length ? failure('missing', 'The library has no such folder.', 404) : Response.json(entries, { headers });
    }
    // R2 skips the transfer where an entity tag fails. The dates are compared below, in the whole seconds an HTTP date holds,
    // which R2 would compare against its millisecond upload times.
    const onlyIf = new Headers();
    for (const header of ['If-Match', 'If-None-Match']) {
      const value = request.headers.get(header);
      if (value !== null) onlyIf.set(header, value);
    }
    const file = await env.LIBRARY.get(key, { onlyIf });
    if (!file) return failure('missing', 'The library has no such file.', 404);
    const answer = { ...headers, ETag: file.httpEtag, 'Last-Modified': file.uploaded.toUTCString(),
      'Content-Type': file.httpMetadata?.contentType ?? (key.endsWith('.json') ? 'application/json' : 'application/octet-stream') };
    const status = readStatus(request.headers, file);
    if (status !== 200 || request.method === 'HEAD') await file.body?.cancel();
    if (status !== 200) return new Response(null, { status, headers: answer });
    return new Response(request.method === 'HEAD' ? null : file.body, { headers: { ...answer, 'Content-Length': String(file.size) } });
  },
};

/** R2 omitted the body if an ETag failed. Evaluate all applicable preconditions in HTTP order. */
function readStatus(headers: Headers, file: LibraryObject): 200 | 304 | 412 {
  const match = headers.get('If-Match'), modified = Math.floor(file.uploaded.getTime() / 1000);
  if (match !== null) {
    if (!file.body && match.trim() !== '*') {
      // Strong comparison; a quoted tag can itself contain a comma.
      const tags = match.match(/(?:W\/)?"[^"]*"/g);
      if (!tags?.includes(file.httpEtag)) return 412;
    }
  } else if (modified > Date.parse(headers.get('If-Unmodified-Since') ?? '') / 1000) return 412;

  if (!file.body) return 304;
  if (!headers.has('If-None-Match') && modified <= Date.parse(headers.get('If-Modified-Since') ?? '') / 1000) return 304;
  return 200;
}

/** A folder's files and folders, as Caddy's file_server lists one: folders end in a slash, and hidden names are left out. */
async function listing(bucket: Bucket, prefix: string) {
  const entries: ListingEntry[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, delimiter: '/', ...cursor && { cursor } });
    for (const folder of page.delimitedPrefixes) entries.push({ name: folder.slice(prefix.length), size: 0, is_dir: true });
    for (const file of page.objects) entries.push({ name: file.key.slice(prefix.length), size: file.size, mod_time: file.uploaded.toISOString(), is_dir: false });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return entries.filter(entry => entry.name && !entry.name.startsWith('.'));
}
