import { SolverError } from '../solver.js';
import { expired, type RowFile } from './rows.js';

export const sessionStorageBytes = 128 * 1024 * 1024;

export function memoryRows(budget: { used: number }): RowFile {
  const blockSize = 64 * 1024, blocks: Uint8Array[] = [];
  let length = 0, closed = false;
  function transfer(bytes: Uint8Array, at: number, write: boolean) {
    if (closed) throw expired();
    const count = write ? bytes.length : Math.max(0, Math.min(bytes.length, length - at));
    const needed = Math.ceil((at + count) / blockSize) - blocks.length;
    if (write && needed > 0) {
      if (budget.used + needed * blockSize > sessionStorageBytes)
        throw new SolverError('storage', 'Browser storage is unavailable and this simulation exceeds session memory. Shorten its duration or record fewer signals.');
      while (blocks.length * blockSize < at + count) { blocks.push(new Uint8Array(blockSize)); budget.used += blockSize; }
    }
    for (let offset = 0; offset < count;) {
      const position = at + offset, block = blocks[Math.floor(position / blockSize)]!, within = position % blockSize;
      const size = Math.min(count - offset, blockSize - within);
      if (write) block.set(bytes.subarray(offset, offset + size), within);
      else bytes.set(block.subarray(within, within + size), offset);
      offset += size;
    }
    if (write) length = Math.max(length, at + count);
    return count;
  }
  return { file: { read: (into, at) => transfer(into, at, false), write: (from, at) => transfer(from, at, true) },
    async remove() { closed = true; budget.used -= blocks.length * blockSize; blocks.length = 0; } };
}
