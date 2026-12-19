import * as z from 'zod';
import type { Models } from './models.js';
import type { monitorsOf } from './monitors.js';
import { type CompiledFile, bytesSchema, compiled, positions, words } from './messagepack.js';
import { collections, freeze, type Bus, type Collection, type Device, type ElementRef, type Signal } from './case.js';
import { CaseRows, CaseDocument, type CaseKeys, type CaseFields } from './document.js';
import { observedSchema, targetKey, type FieldInfo, type FieldGroup } from './fields.js';
import type { NetworkModel } from './connections.js';

type RowOffsets = Record<Collection, Uint32Array>;
export interface ReadinessIssue { readonly field: string; readonly message: string }
export interface CaseIssue extends ReadinessIssue { readonly ref: ElementRef | null }

export interface CaseReader {
  readonly network: NetworkModel;
  readRow(bytes: Uint8Array, offsets: Uint32Array, index: number): Bus | Device | Signal;
  caseIssues(document: CaseDocument): CaseIssue[];
  monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>>;
  monitors: typeof monitorsOf;
}

type Bytes = Uint8Array<ArrayBuffer>;
/** One value for each row, checked where it lies: a large case has a million of them. */
const perRow = <T>(is: (value: unknown) => value is T) => z.custom<T[]>(value => Array.isArray(value) && value.every(is));
const rowsSchema = {
  ids: perRow((value): value is string => typeof value === 'string'),
  nativeIds: perRow((value): value is string | number => typeof value === 'string' || typeof value === 'number'),
  names: perRow((value): value is string | null => typeof value === 'string' || value === null),
  offsets: bytesSchema,
  classes: z.array(z.object({ name: z.string(), rows: bytesSchema, fields: z.record(z.string(), observedSchema) })),
};
/** The index gconnect writes beside a case's rows. */
const indexSchema = z.object({
  kind: z.literal('case'), digest: z.string(),
  info: z.custom<CaseKeys['info']>(value => typeof value === 'object' && value !== null),
  buses: z.object({ ...rowsSchema, columns: z.record(z.string(), bytesSchema) }),
  devices: z.object({ ...rowsSchema, from: bytesSchema, to: bytesSchema }),
  signals: z.object(rowsSchema),
});
type Encoded = z.infer<typeof indexSchema>;

export interface FileIndex extends CaseKeys {
  bytes: Bytes;
  digest: string;
  offsets: RowOffsets;
  names: Record<Collection, (string | null)[]>;
  coordinates: Record<string, Float64Array>;
  from: Uint32Array;
  to: Uint32Array;
}

export function caseFields(document: CaseDocument): CaseFields {
  const fields = new Map<string, readonly FieldInfo[]>();
  for (const target of [...document.targets, ...collections.map(collection => ({ collection }))])
    fields.set(targetKey(target), document.fields(target));
  return { targets: document.targets, fields };
}

/** Read only the compiled column index. The native payload stays packed. */
export async function indexFile(file: CompiledFile): Promise<FileIndex> {
  const { index, data } = await compiled(file, 'case', indexSchema);
  return caseIndex(index, data);
}

export function caseIndex(index: Encoded, data: Bytes): FileIndex {
  const keys = {} as CaseKeys['keys'], offsets = {} as RowOffsets, names = {} as FileIndex['names'];
  const observed: FieldGroup[] = [];
  for (const collection of collections) {
    const encoded = index[collection];
    const { ids, nativeIds } = encoded;
    const classes = new Map<string, Uint32Array<ArrayBuffer>>();
    for (const { name, rows, fields } of encoded.classes) {
      const indices = positions(rows);
      if (indices.length && indices[indices.length - 1]! >= ids.length) throw new Error('Invalid class index.');
      classes.set(name, indices);
      observed.push({ target: { collection, class: name }, total: indices.length, fields });
    }
    offsets[collection] = positions(encoded.offsets);
    if (ids.length !== nativeIds.length || offsets[collection].length !== ids.length + 1 ||
        offsets[collection][ids.length]! > data.length) throw new Error('Invalid case index.');
    keys[collection] = { ids, nativeIds, classes };
    names[collection] = encoded.names;
  }
  const coordinates: FileIndex['coordinates'] = {};
  for (const [key, bin] of Object.entries(index.buses.columns)) {
    const column = bin.byteOffset % 8 ? bin.slice() : bin;
    if (column.length !== keys.buses.ids.length * 8) throw new Error('Invalid bus column.');
    coordinates[key] = new Float64Array(column.buffer, column.byteOffset, column.length / 8);
  }
  const from = words(index.devices.from), to = words(index.devices.to);
  if (from.length !== to.length || from.length !== (keys.devices.classes.get('Branch')?.length ?? 0)) throw new Error('Invalid branch index.');
  return { bytes: data, digest: index.digest, info: index.info, keys, offsets, names, coordinates, from, to, observed };
}

/** A synchronous view of the worker's index over the same immutable file. */
export function indexedDocument(reader: Pick<CaseReader, 'network' | 'readRow'>, index: FileIndex, models?: Models) {
  freeze(index.info);
  const rows = new CaseRows(index, (collection, i) => reader.readRow(index.bytes, index.offsets[collection], i));
  return new CaseDocument(reader.network, rows, models);
}
