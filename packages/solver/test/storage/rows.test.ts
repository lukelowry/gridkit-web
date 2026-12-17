import { expect, it, vi } from 'vitest';
import { rowFiles, sessionStorageBytes } from '../../src/recording.js';

it('stores rows across memory blocks and releases a removed recording', async () => {
  vi.stubGlobal('FileSystemFileHandle', undefined);
  try {
    const open = await rowFiles('runs');
    const first = await open('first'), second = await open('second');
    const boundary = 64 * 1024 - 1, buffer = new Uint8Array(4);
    expect(first.file.write(Uint8Array.of(7, 8), boundary)).toBe(2);
    expect(first.file.read(buffer, boundary - 1)).toBe(3);
    expect([...buffer]).toEqual([0, 7, 8, 0]);
    expect(second.file.read(buffer, boundary)).toBe(0);
    expect(() => first.file.write(Uint8Array.of(9), sessionStorageBytes)).toThrow(/session memory/);
    expect(first.file.read(buffer, boundary)).toBe(2);
    await first.remove();
    await first.remove();
    expect(() => first.file.read(buffer, 0)).toThrow(/expired/);
    expect(second.file.write(Uint8Array.of(1), 0)).toBe(1);
    await second.remove();
  } finally { vi.unstubAllGlobals(); }
});
