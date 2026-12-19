export interface FileMetadata {
  etag: string;
  modified: Date;
  size: number;
  type?: string | undefined;
}

export const headers = { 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' };

/** The media type used for both publishing and serving a library file. */
export function contentType(key: string) {
  if (key.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

/** Both storage backends apply preconditions to the same revision as the bytes they return. */
export function fileResponse(key: string, request: Request, file: FileMetadata,
  body: () => ReadableStream<Uint8Array>) {
  const status = readStatus(request.headers, file);
  const answer = { ...headers, ETag: file.etag, 'Last-Modified': file.modified.toUTCString(), 'Content-Type': file.type ?? contentType(key) };
  if (status !== 200) return new Response(null, { status, headers: answer });
  const stream = request.method === 'HEAD' ? null : body();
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
