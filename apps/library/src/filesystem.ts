import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileResponse, inventoryFile, unsatisfied, type Storage } from 'library';
import { missing, scan } from 'library/node';

export function filesystem(root: string): Storage {
  return {
    async read(key, request) {
      if (key === inventoryFile) return Response.json(await scan(root, request.signal, true), {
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
          const range = request.headers.has('If-Range') ? null : request.headers.get('Range');
          const part = range ? byteRange(range, size) : undefined;
          if (part === null) return unsatisfied(size);
          return fileResponse(key, request, { size, etag, modified: info.mtime }, () => {
            const stream = file.createReadStream(part ? { start: part.start, end: part.start + part.length - 1 } : {});
            streaming = true;
            return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
          }, part);
        } finally { if (!streaming) await file.close(); }
      } catch (cause) {
        if (missing(cause)) return null;
        throw cause;
      }
    },
  };
}

/** Single byte ranges, including suffixes. Ignore unsupported range units and multiple ranges. */
function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end ? null : { start, length: end - start + 1 };
}
