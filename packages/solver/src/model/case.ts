import { decode } from '@msgpack/msgpack';
import { decodeInput, packInput, rowOffsets } from './messagepack.js';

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

export function parseCase(source: string | Uint8Array): Case {
  const value = decodeInput(source, 'case') as Case;
  if (!Array.isArray(value?.buses) || !Array.isArray(value.devices)) throw new Error('Expected a GridKit case.');
  if (Object.hasOwn(value, 'monitors')) throw new Error('A case cannot specify output files.');
  return value;
}

export function readRow(bytes: Uint8Array, offsets: Uint32Array, index: number): Bus | Device | Signal {
  return decode(bytes.subarray(offsets[index], offsets[index + 1])) as Bus | Device | Signal;
}

/** Only uploaded JSON needs encoding. The page and solver share the same packed representation. */
export function readCase(source: string | Uint8Array<ArrayBuffer>) {
  const value = parseCase(source);
  const bytes = typeof source === 'string' ? packInput(value, source.length) : source;
  return { value, bytes, offsets: rowOffsets(bytes) };
}
