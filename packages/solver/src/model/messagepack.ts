import { decode, Encoder } from '@msgpack/msgpack';
import type { RowOffsets } from './case-file.js';

/** Use the same numeric representation in the Docker build and for JSON uploads.
 * Reserve 64-bit integer tags for BigInt. Larger JS numbers are reals, never 32-bit WASM indices. */
export function packInput(value: unknown, sourceLength = 0) {
  const initialBufferSize = Math.max(2048, sourceLength >>> 1);
  return new Encoder({ useBigInt64: true, initialBufferSize }).encodeSharedRef(value);
}

/** Decode exactly the format selected by the filename. */
export function decodeInput(source: string | Uint8Array, kind: string): unknown {
  try {
    return typeof source === 'string' ? JSON.parse(source) : decode(source, {
      maxArrayLength: source.length, maxMapLength: source.length >>> 1,
    });
  } catch {
    throw new Error(`The ${kind} file does not contain valid ${typeof source === 'string' ? 'JSON' : 'MessagePack'}.`);
  }
}

/** The decoder has already read the document. Skip values without materializing another copy of each row. */
export function rowOffsets(bytes: Uint8Array): RowOffsets {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;
  function size(width: number) {
    const at = pos;
    pos += width;
    return width === 1 ? view.getUint8(at) : width === 2 ? view.getUint16(at) : view.getUint32(at);
  }
  // Maps and arrays encode their count in the tag or in the next two or four bytes.
  function count(tag: number) {
    return tag < 0xa0 ? tag & 15 : size(tag & 1 ? 4 : 2);
  }
  function skip() {
    for (let pending = 1; pending > 0;) {
      const tag = view.getUint8(pos++);
      pending--;
      if (tag < 0x80 || tag >= 0xe0 || tag === 0xc0 || tag === 0xc2 || tag === 0xc3) continue;
      if (tag < 0x90 || tag === 0xde || tag === 0xdf) pending += count(tag) * 2;
      else if (tag < 0xa0 || tag === 0xdc || tag === 0xdd) pending += count(tag);
      else if (tag < 0xc0) pos += tag & 31;
      else if (tag >= 0xd9) {
        const length = size(1 << (tag - 0xd9));
        pos += length;
      } else if (tag === 0xca || tag === 0xcb) pos += tag === 0xca ? 4 : 8;
      else if (tag >= 0xcc && tag <= 0xd3) pos += 1 << (tag & 3);
      else throw new Error('Expected a GridKit value.');
    }
  }

  const offsets: RowOffsets = { buses: new Uint32Array(), devices: new Uint32Array(), signals: new Uint32Array() };
  const fields = count(view.getUint8(pos++));
  for (let i = 0; i < fields; i++) {
    const start = pos;
    skip();
    const key = decode(bytes.subarray(start, pos));
    if (key !== 'buses' && key !== 'devices' && key !== 'signals') { skip(); continue; }
    const tag = view.getUint8(pos++);
    if ((tag < 0x90 || tag >= 0xa0) && tag !== 0xdc && tag !== 0xdd) throw new Error(`Expected an array of ${key}.`);
    const length = count(tag);
    if (length > bytes.length - pos) throw new Error('Truncated case.');
    const rows = offsets[key] = new Uint32Array(length + 1);
    for (let row = 0; row < length; row++) {
      rows[row] = pos;
      skip();
    }
    rows[length] = pos;
  }
  return offsets;
}
