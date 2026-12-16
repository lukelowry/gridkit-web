export interface FileMetadata {
  etag: string;
  modified: Date;
  size: number;
  type?: string | undefined;
}

export const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };
const files = { ...headers, 'Accept-Ranges': 'bytes' };

/** The media type used for both publishing and serving a library file. */
export function contentType(key: string) {
  if (key.endsWith('.json')) return 'application/json';
  if (key.endsWith('.pmtiles')) return 'application/vnd.pmtiles';
  return 'application/octet-stream';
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
