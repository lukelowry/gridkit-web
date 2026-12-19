import { constants } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileResponse, inventoryFile, type Storage } from 'library';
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
          return fileResponse(key, request, { size, etag, modified: info.mtime }, () => {
            const stream = file.createReadStream();
            streaming = true;
            return Readable.toWeb(stream) as ReadableStream<Uint8Array>;
          });
        } finally { if (!streaming) await file.close(); }
      } catch (cause) {
        if (missing(cause)) return null;
        throw cause;
      }
    },
  };
}
