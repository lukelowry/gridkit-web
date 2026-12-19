import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { inventoryFile } from 'library';
import { fileResponse } from './response.ts';
import { missing, scan } from './inventory.ts';

export async function readFile(root: string, key: string, request: Request) {
  if (key === inventoryFile) return Response.json(await scan(root, request.signal), {
    headers: { 'Cache-Control': 'no-store' },
  });
  try {
    const path = join(root, key);
    if (await realpath(path) !== path) return null;
    const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    let streaming = false;
    try {
      const info = await file.stat({ bigint: true });
      if (!info.isFile()) return null;
      const size = Number(info.size);
      const etag = `"${info.dev}-${info.ino}-${info.size}-${info.mtimeNs}-${info.ctimeNs}"`;
      return fileResponse(request, { size, etag, modified: info.mtime }, () => {
        const stream = file.createReadStream();
        streaming = true;
        return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
      });
    } finally { if (!streaming) await file.close(); }
  } catch (cause) {
    if (missing(cause)) return null;
    throw cause;
  }
}
