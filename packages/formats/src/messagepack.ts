import { decode } from '@msgpack/msgpack';
import * as z from 'zod';

export function unpack<T>(bytes: Uint8Array): T {
  return decode(bytes, { maxArrayLength: bytes.length, maxMapLength: bytes.length >>> 1 }) as T;
}

interface Header { kind: string; digest: string; caseDigest?: string }
/** A bin of a compiled index, as it is decoded. */
export const bytesSchema = z.custom<Uint8Array<ArrayBuffer>>(value => value instanceof Uint8Array);

export async function digest(data: Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('');
}

/** gconnect writes a portable pair. The HTTP library already supplies its two parts. */
export type CompiledFile = File | { readonly name: string; readonly index: Blob; readonly data: Blob };

export function nativePayload(file: CompiledFile, size: number): Blob {
  return 'data' in file ? file.data : file.slice(file.size - size, file.size, 'application/msgpack');
}

export function portableFile(file: CompiledFile): File {
  if (!('data' in file)) return file;
  const { name, index, data } = file;
  if (index.size > 0xffffffff || data.size > 0xffffffff) throw new Error('File too large to download.');
  const prefix = new Uint8Array([0x92, 0xc6, 0, 0, 0, 0]);
  const payload = new Uint8Array([0xc6, 0, 0, 0, 0]);
  new DataView(prefix.buffer).setUint32(2, index.size);
  new DataView(payload.buffer).setUint32(1, data.size);
  return new File([prefix, index, payload, data], name, { type: 'application/msgpack' });
}

async function parts(file: CompiledFile, invalid: () => Error) {
  if ('data' in file) {
    const [index, data] = await Promise.all([file.index.arrayBuffer(), file.data.arrayBuffer()]);
    return { header: new Uint8Array(index), data: new Uint8Array(data) };
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  // gconnect writes [bin32(index), bin32(data)]. Reject raw maps before decoding any rows.
  if (bytes.length < 11 || bytes[0] !== 0x92 || bytes[1] !== 0xc6) throw invalid();
  const view = new DataView(bytes.buffer), end = 6 + view.getUint32(2);
  if (end + 5 >= bytes.length || bytes[end] !== 0xc6 || view.getUint32(end + 1) !== bytes.length - end - 5) throw invalid();
  // The worker transfers the payload and keeps the index.
  return { header: bytes.slice(6, end), data: bytes.subarray(end + 5) };
}

/** A compiled file's index and payload. The index is read as `schema` says its compiler wrote it, whoever served the file. */
export async function compiled<T extends Header>(file: CompiledFile, kind: T['kind'], schema: z.ZodType<T>, owner?: string) {
  const invalid = () => new Error('Choose a compiled .' + kind + '.msgpack file.');
  const { header, data } = await parts(file, invalid);
  let index: T;
  try { index = schema.parse(unpack(header)); } catch { throw invalid(); }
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
