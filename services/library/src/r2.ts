import { caseFolder, caseFolders, named } from '@gridkit/library/layout';
import type { ListingEntry } from '@gridkit/library/http/listing';

interface LibraryObject {
  readonly httpEtag: string;
  readonly uploaded: Date;
  readonly size: number;
  readonly httpMetadata?: { readonly contentType?: string };
  /** The bytes a ranged read asked for, as R2 parsed the Range header. */
  readonly range?: { readonly offset?: number; readonly length?: number; readonly suffix?: number };
  readonly body?: ReadableStream;
}

/** The R2 operations needed to read the library. */
export interface Bucket {
  list(options: { prefix: string; delimiter: string; cursor?: string }): Promise<{
    readonly objects: readonly { readonly key: string; readonly size: number; readonly uploaded: Date }[];
    readonly delimitedPrefixes: readonly string[];
    readonly truncated: boolean;
    readonly cursor?: string;
  }>;
  /**
   * A file, without its body where `onlyIf`'s preconditions fail, and with only the bytes `range`'s Range header names; null
   * where there is none. Throws an error ending in `(10039)` for a range past the file's end.
   */
  get(key: string, options: { onlyIf: Headers; range?: Headers }): Promise<LibraryObject | null>;
  head(key: string): Promise<{ readonly size: number } | null>;
}

const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
const files = { ...headers, 'Accept-Ranges': 'bytes' };
const failure = (code: string, message: string, status: number) => Response.json({ code, message }, { status, headers });

/** Read a file or folder at a URL pathname relative to the library root. */
export async function readLibrary(pathname: string, requestHeaders: Headers, bucket: Bucket): Promise<Response> {
  if (pathname === '/health') return new Response(null, { status: 204 });
  let key: string;
  try { key = decodeURIComponent(pathname.slice(1)); } catch { return failure('invalid', 'Invalid path.', 400); }
  if (key === '' || key.endsWith('/')) {
    const entries = await listing(bucket, key);
    if (entries.some(entry => !entry.is_dir && named(entry.name)?.kind === 'case')) {
      for (const folder of Object.keys(caseFolders)) {
        if (!entries.some(entry => entry.name === folder + '/')) entries.push({ name: folder + '/', size: 0, is_dir: true });
      }
    } else if (key && !entries.length) {
      // R2 only stores objects. An empty resource directory still belongs to its case.
      const parts = key.slice(0, -1).split('/'), folder = parts.pop()!;
      const parent = parts.length ? parts.join('/') + '/' : '';
      if (!caseFolder(folder) || !(await listing(bucket, parent)).some(entry => !entry.is_dir && named(entry.name)?.kind === 'case')) {
        return failure('missing', 'The library has no such folder.', 404);
      }
    }
    return Response.json(entries, { headers });
  }
  // R2 can skip the transfer for ETags. Compare dates below at HTTP's whole-second precision.
  const onlyIf = new Headers();
  for (const header of ['If-Match', 'If-None-Match']) {
    const value = requestHeaders.get(header);
    if (value !== null) onlyIf.set(header, value);
  }
  // A range read by tile: PMTiles readers ask for the bytes they need. An If-Range read takes the whole file.
  let file: LibraryObject | null;
  try {
    file = await bucket.get(key, { onlyIf, ...!requestHeaders.has('If-Range') && { range: requestHeaders } });
  } catch (cause) {
    if (!(cause instanceof Error && cause.message.endsWith('(10039)'))) throw cause;
    const found = await bucket.head(key);
    return found ? new Response(null, { status: 416, headers: { ...files, 'Content-Range': `bytes */${found.size}` } })
      : failure('missing', 'The library has no such file.', 404);
  }
  if (!file) return failure('missing', 'The library has no such file.', 404);
  const answer = { ...files, ETag: file.httpEtag, 'Last-Modified': file.uploaded.toUTCString(),
    'Content-Type': file.httpMetadata?.contentType ?? (key.endsWith('.json') ? 'application/json'
      : key.endsWith('.pmtiles') ? 'application/vnd.pmtiles' : 'application/octet-stream') };
  const status = readStatus(requestHeaders, file);
  if (status !== 200) {
    await file.body?.cancel();
    return new Response(null, { status, headers: answer });
  }
  const part = requestHeaders.has('Range') && !requestHeaders.has('If-Range') && partOf(file);
  if (part) return new Response(file.body, { status: 206, headers: { ...answer, 'Content-Length': String(part.length),
    'Content-Range': `bytes ${part.start}-${part.start + part.length - 1}/${file.size}` } });
  return new Response(file.body, { headers: { ...answer, 'Content-Length': String(file.size) } });
}

/** The bytes R2 served for a range, clipped at the end of the object. */
function partOf({ range, size }: LibraryObject) {
  if (!range) return;
  const start = range.suffix === undefined ? range.offset ?? 0 : Math.max(size - range.suffix, 0);
  const length = Math.min(range.length ?? size - start, size - start);
  return length > 0 ? { start, length } : undefined;
}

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
