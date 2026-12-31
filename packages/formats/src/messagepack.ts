import { decode, encode } from '@msgpack/msgpack';

export type Bytes = Uint8Array<ArrayBuffer>;
/** What a value holds. Null, a list and an object have no kind. */
export type Kind = 'number' | 'bool' | 'text' | null;

/** The MessagePack of a JSON document, whatever it says. The encoder answers a view of a larger buffer, so it is copied out. */
export const pack = (json: string): Bytes => encode(JSON.parse(json)).slice();

export function unpack<T>(bytes: Uint8Array): T {
  return decode(bytes, { maxArrayLength: bytes.length, maxMapLength: bytes.length >>> 1 }) as T;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
/** Bytes after the code of each number, from 0xca. */
const numberSizes = [4, 8, 1, 2, 4, 8, 1, 2, 4, 8];

/** Reads a document where it lies, stepping over what is not asked for. */
export class Reader {
  /** Where the next value starts. */
  at = 0;
  readonly #bytes: Bytes;
  readonly #view: DataView;
  readonly #keys = Array.from({ length: 1024 }, (): string[] => []);

  constructor(bytes: Bytes) {
    this.#bytes = bytes;
    this.#view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  #expected(what: string): never {
    this.#holds(1);
    throw new Error(`Expected ${what} at byte ${this.at}.`);
  }
  /** Refuses a file that ends within the next `size` bytes. */
  #holds(size: number) { if (size > this.#bytes.length - this.at) throw new Error('The file is incomplete.'); }

  /** Reads a length held in its code, in `fixed` and the bits of `mask`, or in the 16 or 32 bits after code `wide` or the next. */
  #length(fixed: number, mask: number, wide: number, what: string): number {
    const code = this.#bytes[this.at]!;
    let length: number, size: number;
    if ((code & ~mask) === fixed) { length = code & mask; size = 1; }
    else if (code === wide) { this.#holds(size = 3); length = this.#view.getUint16(this.at + 1); }
    else if (code === wide + 1) { this.#holds(size = 5); length = this.#view.getUint32(this.at + 1); }
    else if (code === 0xd9 && fixed === 0xa0) { this.#holds(size = 2); length = this.#view.getUint8(this.at + 1); }
    else return this.#expected(what);
    // Every item takes a byte, so no length exceeds what is left.
    this.#holds(size + length);
    this.at += size;
    return length;
  }
  get isMap() { const code = this.#bytes[this.at]!; return (code & 0xf0) === 0x80 || code === 0xde || code === 0xdf; }
  get isFalse() { return this.#bytes[this.at] === 0xc2; }
  /** Enters the object here, and answers how many entries follow. */
  map() { return this.#length(0x80, 0x0f, 0xde, 'an object'); }
  /** Enters the list here, and answers how many items follow. */
  list() { return this.#length(0x90, 0x0f, 0xdc, 'a list'); }

  kind(): Kind {
    const code = this.#bytes[this.at]!;
    if (code < 0x80 || code >= 0xe0 || (code >= 0xca && code <= 0xd3)) return 'number';
    if ((code >= 0xa0 && code < 0xc0) || (code >= 0xd9 && code <= 0xdb)) return 'text';
    return code === 0xc2 || code === 0xc3 ? 'bool' : null;
  }

  text(): string {
    const length = this.#length(0xa0, 0x1f, 0xda, 'text'), start = this.at, end = this.at += length;
    // Short ASCII is quicker to spell out than to decode.
    let text = '';
    for (let i = start; i < end; i++) {
      const code = this.#bytes[i]!;
      if (length > 24 || code > 127) return utf8.decode(this.#bytes.subarray(start, end));
      text += String.fromCharCode(code);
    }
    return text;
  }

  /** The text here, made only once: a large case spells the same few hundred keys and classes millions of times. */
  key(): string {
    const from = this.at, length = this.#length(0xa0, 0x1f, 0xda, 'text'), start = this.at, bytes = this.#bytes;
    let hash = length;
    for (let i = start; i < start + length; i++) hash = (Math.imul(hash, 31) + bytes[i]!) | 0;
    const known = this.#keys[hash & 1023]!;
    next: for (const key of known) {
      if (key.length !== length) continue;
      for (let i = 0; i < length; i++) if (key.charCodeAt(i) !== bytes[start + i]) continue next;
      this.at = start + length;
      return key;
    }
    this.at = from;
    const key = this.text();
    // Only ASCII is compared above.
    if (key.length === length) known.push(key);
    return key;
  }

  /** The number here, or NaN for anything else. */
  number(): number {
    const at = this.at, code = this.#bytes[at]!, view = this.#view;
    this.skip();
    if (code < 0x80) return code;
    if (code >= 0xe0) return code - 0x100;
    switch (code) {
      case 0xca: return view.getFloat32(at + 1);
      case 0xcb: return view.getFloat64(at + 1);
      case 0xcc: return view.getUint8(at + 1);
      case 0xcd: return view.getUint16(at + 1);
      case 0xce: return view.getUint32(at + 1);
      case 0xcf: return Number(view.getBigUint64(at + 1));
      case 0xd0: return view.getInt8(at + 1);
      case 0xd1: return view.getInt16(at + 1);
      case 0xd2: return view.getInt32(at + 1);
      case 0xd3: return Number(view.getBigInt64(at + 1));
      default: return NaN;
    }
  }

  value<T>(): T {
    const start = this.at;
    this.skip();
    return unpack<T>(this.#bytes.subarray(start, this.at));
  }

  skip(): void {
    const code = this.#bytes[this.at]!;
    if (code < 0x80 || code >= 0xe0 || code === 0xc0 || code === 0xc2 || code === 0xc3) this.at++;
    else if (code >= 0xca && code <= 0xd3) {
      const size = 1 + numberSizes[code - 0xca]!;
      this.#holds(size);
      this.at += size;
    }
    else if (this.isMap) for (let n = this.map() * 2; n > 0; n--) this.skip();
    else if (code < 0xa0 || code === 0xdc || code === 0xdd) for (let n = this.list(); n > 0; n--) this.skip();
    else { const length = this.#length(0xa0, 0x1f, 0xda, 'a value'); this.at += length; }
  }

  /** Refuses a file cut short, or with more after its document. */
  end() { if (this.at !== this.#bytes.length) this.#expected('the end of the file'); }
}

const type = 'application/msgpack';
/** The longest text every browser holds. Past it, Chromium reads a file as empty. */
const maxJson = 2 ** 29 - 24;

async function digestOf(bytes: Bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** A file read once: `data` is what a solver is given, named by its digest, and `value` what `index` found in it. */
export interface Input<T> { readonly digest: string; readonly data: Blob; readonly value: T }

/** Reads a GridKit file, JSON or MessagePack. Both are MessagePack from here on. */
export async function readInput<T>(file: File, index: (bytes: Bytes) => T): Promise<Input<T>> {
  try {
    const json = file.name.endsWith('.json');
    if (json && file.size > maxJson) throw new Error('JSON files must be smaller than 512 MB. Use MessagePack.');
    const bytes = json ? pack(await file.text()) : new Uint8Array(await file.arrayBuffer());
    const data = json ? new Blob([bytes], { type }) : file;
    const [digest, value] = await Promise.all([digestOf(bytes), index(bytes)]);
    return { digest, data, value };
  } catch (cause) {
    if (cause instanceof SyntaxError) throw new Error(`${file.name} is not valid JSON.`, { cause });
    throw new Error(`${file.name}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}
