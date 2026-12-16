import { constants } from 'node:fs';
import { open, readdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { catalogOf, inventoryFile, libraryConfigFile, libraryPath, parseLibraryConfig, visibleName, type LibraryEntry } from 'library';
import { fileResponse, unsatisfied, type Storage } from './server.ts';

/** Both a mounted directory and a static build produce the same catalog. */
export async function scan(root: string, signal?: AbortSignal, live = false) {
  const entries: LibraryEntry[] = [];
  const waiting = [''];
  while (waiting.length) {
    const folder = waiting.pop()!;
    signal?.throwIfAborted();
    for (const item of await readdir(join(root, folder), { withFileTypes: true })) {
      if (!visibleName.test(item.name)) continue;
      const path = folder + item.name;
      if (item.isDirectory() && (path === 'cases' || path === 'geography' || folder.startsWith('cases/'))) waiting.push(path + '/');
      if (!item.isFile() || !libraryPath(path)) continue;
      try { entries.push({ path, size: (await stat(join(root, path))).size }); }
      catch (cause) { if (!missing(cause)) throw cause; }
    }
  }
  const path = join(root, libraryConfigFile);
  try {
    if (await realpath(path) !== path) throw new Error('Expected a regular configuration file.');
    return catalogOf(entries, await parseLibraryConfig(await readFile(path, 'utf8')));
  } catch (cause) {
    if (missing(cause)) return catalogOf(entries, {});
    if (!live) throw cause;
    console.error('Invalid library configuration', cause);
    return { ...catalogOf(entries, {}), configError: 'Could not read ' + libraryConfigFile + '.' };
  }
}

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

function missing(cause: unknown) {
  return ['ENOENT', 'ENOTDIR', 'ELOOP'].includes((cause as NodeJS.ErrnoException).code ?? '');
}

/** Single byte ranges, including suffixes. Ignore unsupported range units and multiple ranges. */
function byteRange(value: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start > end ? null : { start, length: end - start + 1 };
}
