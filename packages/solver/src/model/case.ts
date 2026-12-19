import { Encoder } from '@msgpack/msgpack';
import type { RowOffsets } from './case-file.js';

/** The GridKit case format. */
export type JsonObject = Readonly<Record<string, unknown>>;
export interface Bus extends JsonObject {
  readonly number: number;
  readonly class: string;
  readonly name: string;
  readonly params: JsonObject;
}
export interface Device extends JsonObject {
  readonly id: string;
  readonly class: string;
  readonly ports: Readonly<Record<string, number>>;
  readonly params: JsonObject;
}
export interface Signal extends JsonObject {
  readonly signal_id: number;
  readonly name: string;
}
export interface Case extends JsonObject {
  readonly header: JsonObject;
  readonly params: JsonObject;
  readonly buses: readonly Bus[];
  readonly devices: readonly Device[];
  readonly signals?: readonly Signal[] | undefined;
}
export type Collection = 'buses' | 'devices' | 'signals';
export interface ElementRef<C extends Collection = Collection> { readonly collection: C; readonly id: string }
export const collections: readonly Collection[] = ['buses', 'devices', 'signals'];

export interface Details {
  readonly name: string;
  readonly description: string;
  readonly notes: string;
  readonly baseHz: number;
  readonly baseVA: number;
}

const frozenJson = new WeakSet<object>();
/** Validate and deep-freeze JSON once at import boundaries without allocating a second tree. */
export function freezeJson<T>(value: T): T {
  if (value && typeof value === 'object' && frozenJson.has(value)) return value;
  const path: (string | number)[] = [];
  const fail = (message: string): never => { throw new Error(`${path.join('.') || 'case'}: ${message}`); };
  function visit(item: unknown): void {
    if (typeof item === 'number') {
      if (!Number.isFinite(item)) fail('Expected a finite number.');
      return;
    }
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item !== 'object') return fail('Expected a JSON value.');
    if (Array.isArray(item)) {
      for (let index = 0; index < item.length; index++) { path.push(index); visit(item[index]); path.pop(); }
    } else {
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== Object.prototype && prototype !== null) fail('Expected a JSON object.');
      for (const key in item) if (Object.hasOwn(item, key)) {
        path.push(key); visit((item as Record<string, unknown>)[key]); path.pop();
      }
    }
    Object.freeze(item);
  }
  visit(value);
  if (value && typeof value === 'object') frozenJson.add(value);
  return value;
}

/** Deep-freeze owned data; shared document subtrees are already deeply frozen. */
export function freeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    if (Array.isArray(value)) {
      for (const child of value) freeze(child);
    } else {
      for (const key in value) if (Object.hasOwn(value, key)) freeze(value[key]);
    }
    Object.freeze(value);
  }
  return value;
}

export function createCase(): Case {
  return {
    header: {
      format_version: 0.2,
      format_revision: 0,
      case_name: 'Untitled',
      case_description: '',
      case_comments: '',
    },
    params: {
      freq_base: 60,
      va_base: 100_000_000,
    },
    buses: [],
    devices: [],
    signals: [],
  };
}

export function parseCase(text: string): Case {
  let value: Case;
  try { value = JSON.parse(text); }
  catch { throw new Error('The file does not contain valid JSON.'); }
  if (!Array.isArray(value?.buses) || !Array.isArray(value.devices)) throw new Error('Expected a GridKit case.');
  if (Object.hasOwn(value, 'monitors')) throw new Error('A case cannot specify output files.');
  return value;
}

export function packCase(value: Case) {
  // Reserve 64-bit integer tags for BigInt. Larger JS numbers are reals, never 32-bit WASM indices.
  const initialBufferSize = Math.max(2048, 144 * (value.buses.length + value.devices.length));
  return new Encoder({ useBigInt64: true, initialBufferSize }).encodeSharedRef(value);
}

const decoder = new TextDecoder('utf-8', { fatal: true });

export function readRow(bytes: Uint8Array, offsets: Uint32Array, index: number): Bus | Device | Signal {
  return JSON.parse(decoder.decode(bytes.subarray(offsets[index * 2], offsets[index * 2 + 1])));
}

/** JSON.parse owns syntax. Locate direct row objects in the original UTF-8 for lazy page reads. */
export function readCase(bytes: Uint8Array): { value: Case; offsets: RowOffsets } {
  const value = parseCase(decoder.decode(bytes));
  const offsets = {
    buses: new Uint32Array(value.buses.length * 2), devices: new Uint32Array(value.devices.length * 2),
    signals: new Uint32Array((value.signals?.length ?? 0) * 2),
  };
  let depth = 0, slot = 0, rows: Uint32Array | undefined;
  for (let i = 0; i < bytes.length; i++) {
    const ch = bytes[i];
    if (ch === 34) { // string
      const start = i;
      while (bytes[++i] !== 34) if (bytes[i] === 92) i++;
      if (depth === 1) {
        const key: string = JSON.parse(decoder.decode(bytes.subarray(start, i + 1)));
        rows = key === 'buses' || key === 'devices' || key === 'signals' ? offsets[key] : undefined;
        slot = 0;
      }
    } else if (ch === 123 || ch === 91) { // { or [
      if (depth === 2 && rows && ch === 123) rows[slot++] = i;
      depth++;
    } else if (ch === 125 || ch === 93) {
      depth--;
      if (depth === 2 && rows && ch === 125) rows[slot++] = i + 1;
    }
  }
  return { value, offsets };
}
