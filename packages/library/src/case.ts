import * as z from 'zod';
import { visit } from 'jsonc-parser';

// Check row structure here; freezeJson checks opaque values without cloning them.
const jsonObject = z.record(z.string(), z.unknown());
const identifier = z.int();

const headerSchema = z.object({
  format_version: z.literal(0.2).optional(),
  format_revision: z.int().nonnegative().optional(),
  case_name: z.string(),
  case_description: z.string(),
  case_comments: z.string(),
}).catchall(z.unknown());

const paramsSchema = z.object({
  freq_base: z.number(),
  va_base: z.number(),
}).catchall(z.unknown());

const busSchema = z.object({
  init: z.never({ error: 'Move bus initial values to the state file.' }).optional(),
  number: identifier,
  class: z.string(),
  name: z.string(),
  params: jsonObject,
}).catchall(z.unknown());

const deviceSchema = z.object({
  class: z.string(),
  id: z.string(),
  ports: z.record(z.string(), identifier),
  params: jsonObject,
}).catchall(z.unknown()).superRefine((row, context) => {
  if (row.class === 'Branch') for (const key of ['tap', 'phase']) if (Object.hasOwn(row.params, key))
    context.addIssue({ code: 'custom', path: ['params', key], message: 'Move this branch value to the state file.' });
});

const signalSchema = z.object({
  signal_id: identifier,
  name: z.string(),
}).catchall(z.unknown());

const caseShape = z.object({
  header: headerSchema,
  params: paramsSchema,
  buses: z.array(busSchema),
  devices: z.array(deviceSchema),
  signals: z.array(signalSchema).optional(),
}).catchall(z.unknown());
const caseSchema = caseShape.brand<'Case'>();

type Immutable<T> = T extends object ? { readonly [K in keyof T]: Immutable<T[K]> } : T;

export type CaseValue = Immutable<z.infer<typeof caseShape>>;
export type Case = CaseValue & z.$brand<'Case'>;
export type Bus = Immutable<z.infer<typeof busSchema>>;
export type JsonObject = Bus['params'];
export type Device = Immutable<z.infer<typeof deviceSchema>>;
export type Signal = Immutable<z.infer<typeof signalSchema>>;
export type Collection = 'buses' | 'devices' | 'signals';
export interface ElementRef<C extends Collection = Collection> { readonly collection: C; readonly id: string }
export const collections: readonly Collection[] = ['buses', 'devices', 'signals'];

export type Details =
  Pick<Case['header'], 'case_name' | 'case_description' | 'case_comments'> &
  Pick<Case['params'], 'freq_base' | 'va_base'>;

export function detailsOf(value: Pick<Case, 'header' | 'params'>): Details {
  return {
    case_name: value.header.case_name,
    case_description: value.header.case_description,
    case_comments: value.header.case_comments,
    freq_base: value.params.freq_base,
    va_base: value.params.va_base,
  };
}

export function createCase(): Case {
  return freezeJson(caseSchema.parse({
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
  }));
}

/** UTF-16 offsets into the immutable source text, one row and its params per four offsets. */
export type RowOffsets = Record<Collection, Uint32Array>;
export function parseCase(text: string): Case { return readCase(text).value; }

export function readCase(text: string, index = false): { value: Case; offsets?: RowOffsets } {
  let input: unknown;

  try {
    input = JSON.parse(text);
  } catch {
    throw new Error('The file does not contain valid JSON.');
  }

  const result = caseSchema.safeParse(input);
  if (!result.success) {
    const messages = result.error.issues.slice(0, 4).map(issue => {
      const path = issue.path.join('.') || 'case';
      return `${path}: ${issue.message}`;
    });
    throw new Error(messages.join('\n'));
  }

  const value = freezeJson(result.data);
  const offsets = index ? {
    buses: new Uint32Array(4 * value.buses.length), devices: new Uint32Array(4 * value.devices.length),
    signals: new Uint32Array(4 * (value.signals?.length ?? 0)),
  } : undefined;
  rememberParams(text, value, offsets);
  return offsets ? { value, offsets } : { value };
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

// A case parameter's spelling selects its native numeric type. Keep the imported object text against the immutable params
// shared by the document, its download, and its compiled rows. Only JSON.parse and the case schema judge the input.
const sourceParams = new WeakMap<JsonObject, string>();
export function readRow(text: string, offsets: Uint32Array, index: number): Bus | Device | Signal {
  const i = index * 4;
  const row = JSON.parse(text.slice(offsets[i], offsets[i + 1])) as Bus | Device | Signal;
  if (offsets[i + 2]) sourceParams.set(row.params as JsonObject, text.slice(offsets[i + 2], offsets[i + 3]));
  return freeze(row);
}

function rememberParams(text: string, value: Case, offsets?: RowOffsets) {
  let span: { offsets: Uint32Array; index: number } | undefined;
  let depth = 0;
  let current: { params: JsonObject; depth: number; start: number } | undefined;
  visit(text, {
    onObjectBegin(start, _length, _line, _column, path) {
      // A row's params open three objects deep: the case, the row, its params.
      depth++;
      if (offsets && depth === 2) {
        const [collection, row, ...tail] = path();
        if (!tail.length && typeof row === 'number' && (collection === 'buses' || collection === 'devices' || collection === 'signals')) {
          span = { offsets: offsets[collection], index: row * 4 };
          span.offsets[span.index] = start;
        }
      }
      if (depth !== 3 || current) return;
      const parts = path();
      const [collection, index, key] = parts;
      if (parts.length !== 3 || (collection !== 'buses' && collection !== 'devices') || typeof index !== 'number' || key !== 'params') return;
      const row = value[collection][index];
      if (row) current = { params: row.params, depth, start };
    },
    onObjectEnd(offset, length) {
      if (current && current.depth === depth) {
        sourceParams.set(current.params, text.slice(current.start, offset + length));
        if (span) {
          span.offsets[span.index + 2] = current.start;
          span.offsets[span.index + 3] = offset + length;
        }
        current = undefined;
      }
      if (depth === 2 && span) {
        span.offsets[span.index + 1] = offset + length;
        span = undefined;
      }
      depth--;
    },
  });
}

/** Compile and download use the same writer. Programmatically constructed rows carry ordinary JSON values. */
export function serializeCaseRow(row: Bus | Device): string {
  const { params, ...rest } = row;
  return JSON.stringify(rest).slice(0, -1) + ',"params":' + (sourceParams.get(params) ?? JSON.stringify(params)) + '}';
}

export function serializeCase(value: Case): string {
  const properties = Object.entries(value).map(([key, entry]) => {
    const json = (key === 'buses' || key === 'devices') && value[key].length
      ? '[\n' + value[key].map(row => '    ' + serializeCaseRow(row)).join(',\n') + '\n  ]'
      : JSON.stringify(entry, null, 2).replaceAll('\n', '\n  ');
    return '  ' + JSON.stringify(key) + ': ' + json;
  });
  return '{\n' + properties.join(',\n') + '\n}\n';
}
