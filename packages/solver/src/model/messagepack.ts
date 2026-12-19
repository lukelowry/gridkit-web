import { decode } from '@msgpack/msgpack';

export function unpack<T>(bytes: Uint8Array): T {
  return decode(bytes, { maxArrayLength: bytes.length, maxMapLength: bytes.length >>> 1 }) as T;
}

interface Header { kind: string; digest: string; caseDigest?: string }

export async function digest(data: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}

/** The native payload stays a slice. Only the compiler's index is decoded. */
export async function compiled<T extends Header>(file: Blob, kind: string, owner?: string) {
  const invalid = () => new Error('Choose a compiled .' + kind + '.msgpack file.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  // gconnect writes [bin32(index), bin32(data)]. Reject raw maps before decoding any rows.
  if (bytes.length < 11 || bytes[0] !== 0x92 || bytes[1] !== 0xc6) throw invalid();
  const view = new DataView(bytes.buffer), end = 6 + view.getUint32(2);
  if (end + 5 >= bytes.length || bytes[end] !== 0xc6 || view.getUint32(end + 1) !== bytes.length - end - 5) throw invalid();
  const data = bytes.subarray(end + 5);
  let index: T;
  try {
    // The worker can transfer the payload while retaining independently owned columns.
    index = unpack<T>(bytes.slice(6, end));
    if (index.kind !== kind || typeof index.digest !== 'string') throw invalid();
  } catch { throw invalid(); }
  if (owner && index.caseDigest !== owner) throw new Error('This ' + kind + ' belongs to another case.');
  if (index.digest !== await digest(data))
    throw new Error('The ' + kind + ' and its index do not match.');
  return { index, data };
}

/** A bin can start at any byte offset. Copy only unaligned columns. */
export function words(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.byteLength % 4) throw new Error('Invalid index column.');
  const aligned = bytes.byteOffset % 4 ? bytes.slice() : bytes;
  return new Uint32Array(aligned.buffer, aligned.byteOffset, aligned.length / 4);
}

export function positions(bytes: Uint8Array<ArrayBuffer>) {
  const result = words(bytes);
  for (let i = 1; i < result.length; i++) result[i] = result[i]! + result[i - 1]!;
  return result;
}
