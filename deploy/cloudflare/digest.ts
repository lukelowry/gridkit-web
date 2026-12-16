import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

async function digest(bytes: AsyncIterable<Uint8Array>) {
  const hash = createHash('md5');
  for await (const chunk of bytes) hash.update(chunk);
  return hash.digest('hex');
}

export const fileDigest = (path: string | URL) => digest(createReadStream(path));

/** R2 single-part ETags are content digests. For other validators, compare the complete response. */
export async function matchesFile(url: URL, expected: string, type: string) {
  const head = await fetch(url, { method: 'HEAD', cache: 'no-store' });
  if (head.status === 404) return false;
  if (!head.ok) throw new Error(url.pathname + ' returned HTTP ' + head.status);
  if (head.headers.get('Content-Type')?.split(';')[0] !== type) return false;
  const etag = head.headers.get('ETag');
  const single = /^"([a-f0-9]{32})"$/i.exec(etag ?? '');
  if (single) return single[1]!.toLowerCase() === expected;
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok || !response.body) throw new Error('Could not verify ' + url.pathname);
  return await digest(response.body) === expected;
}
