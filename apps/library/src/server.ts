import type { LibraryEntry } from '@gridkit/library/catalog';
import { inventoryFile, libraryPath } from '@gridkit/library/layout';

export interface Storage {
  inventory(signal: AbortSignal): Promise<LibraryEntry[]>;
  read(key: string, request: Request): Promise<Response | null>;
}

export interface FileMetadata {
  etag: string;
  modified: Date;
  size: number;
  type?: string | undefined;
}

const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
const files = { ...headers, 'Accept-Ranges': 'bytes' };
const failure = (code: string, message: string, status: number) =>
  Response.json({ code, message }, { status, headers: { ...headers, 'Cache-Control': 'no-store' } });

/** The media type used for both publishing and serving a library file. */
export function contentType(key: string) {
  if (key.endsWith('.json')) return 'application/json';
  if (key.endsWith('.yml')) return 'application/yaml';
  if (key.endsWith('.pmtiles')) return 'application/vnd.pmtiles';
  return 'application/octet-stream';
}

/** Use the same stable order and path rules for live and prebuilt inventories. */
export function inventory(entries: LibraryEntry[]) {
  return entries.filter(entry => libraryPath(entry.path)).sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

async function read(storage: Storage, request: Request) {
  let key: string;
  try { key = decodeURIComponent(new URL(request.url).pathname.slice(1)); }
  catch { return failure('invalid', 'Invalid path.', 400); }
  if (key === 'health') return new Response(null, { status: 204 });
  if (key === inventoryFile) {
    const entries = await storage.inventory(request.signal);
    return Response.json(inventory(entries), { headers });
  }
  const result = libraryPath(key) ? await storage.read(key, request) : null;
  return result ?? failure('missing', 'The library has no such file.', 404);
}

export function createLibrary(storage: Storage) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const response = failure('read-only', 'The library is read-only.', 405);
      response.headers.set('Allow', 'GET, HEAD');
      return response;
    }
    let response: Response;
    try { response = await read(storage, request); }
    catch (cause) {
      if (!request.signal.aborted) console.error('Library request failed', cause);
      response = failure('unavailable', 'The library is unavailable.', 503);
    }
    if (request.method !== 'HEAD' || !response.body) return response;
    await response.body.cancel();
    return new Response(null, response);
  };
}

export function unsatisfied(size: number) {
  return new Response(null, { status: 416, headers: { ...files, 'Content-Range': 'bytes */' + size } });
}

/** Both storage backends apply preconditions to the same revision as the bytes they return. */
export function fileResponse(key: string, request: Request, file: FileMetadata,
  body: () => ReadableStream<Uint8Array>, part?: { start: number; length: number }) {
  const status = readStatus(request.headers, file);
  const answer = { ...files, ETag: file.etag, 'Last-Modified': file.modified.toUTCString(), 'Content-Type': file.type ?? contentType(key) };
  if (status !== 200) return new Response(null, { status, headers: answer });
  const stream = request.method === 'HEAD' ? null : body();
  if (part) return new Response(stream, { status: 206, headers: { ...answer, 'Content-Length': String(part.length),
    'Content-Range': `bytes ${part.start}-${part.start + part.length - 1}/${file.size}` } });
  return new Response(stream, { headers: { ...answer, 'Content-Length': String(file.size) } });
}

function readStatus(headers: Headers, file: FileMetadata): 200 | 304 | 412 {
  const match = headers.get('If-Match'), modified = Math.floor(file.modified.getTime() / 1000);
  if (match !== null) {
    if (match.trim() !== '*' && !match.match(/(?:W\/)?"[^"]*"/g)?.includes(file.etag)) return 412;
  } else if (modified > Date.parse(headers.get('If-Unmodified-Since') ?? '') / 1000) return 412;
  const none = headers.get('If-None-Match');
  if (none !== null) {
    if (none.trim() === '*' || none.match(/"[^"]*"/g)?.includes(file.etag)) return 304;
  } else if (modified <= Date.parse(headers.get('If-Modified-Since') ?? '') / 1000) return 304;
  return 200;
}
