import type { RowFile } from '../src/storage/rows.js';

/** A row file held in memory, read and written by position as OPFS's sync access handles are; `removed` once it goes. */
export function memoryRowFile() {
  let data = new Uint8Array(0), size = 0;
  const file: RowFile & { removed: boolean } = {
    removed: false,
    file: {
      read(into: Uint8Array, at: number) {
        const count = Math.max(0, Math.min(into.length, size - at));
        into.set(data.subarray(at, at + count));
        return count;
      },
      write(from: Uint8Array, at: number) {
        if (at + from.length > data.length) {
          const grown = new Uint8Array(Math.max(at + from.length, 2 * data.length));
          grown.set(data);
          data = grown;
        }
        data.set(from, at);
        size = Math.max(size, at + from.length);
        return from.length;
      },
    },
    async remove() { file.removed = true; },
  };
  return file;
}
