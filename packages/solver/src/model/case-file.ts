import { caseFormat, caseStem } from './filenames.js';
import { andesCase, networkModel } from './andes.js';
import { Models } from './models.js';
import type { recordingOf } from './recording.js';
import type { State, StateIssue } from './state.js';
import type { Partition } from './partition.js';
import { collections, freeze, type Bus, type Case, type Collection, type Device, type ElementRef, type Signal } from './case.js';
import { CaseRows, CaseDocument, type CaseKeys, type CaseFields } from './document.js';
import { targetKey, type FieldInfo } from './fields.js';
import type { NetworkModel } from './connections.js';

export type RowOffsets = Record<Collection, Uint32Array>;
export interface ReadinessIssue { readonly field: string; readonly message: string }
export interface CaseIssue extends ReadinessIssue { readonly ref: ElementRef | null }

export interface StateReader {
  parse(text: string): State;
  issues(document: CaseDocument, state: State): StateIssue[];
  offlineDevices(state: State): readonly string[];
}

export interface CaseReader {
  readonly network: NetworkModel;
  readCase(bytes: Uint8Array): { value: Case; offsets: RowOffsets };
  readRow(bytes: Uint8Array, offsets: Uint32Array, index: number): Bus | Device | Signal;
  readonly state: StateReader;
  parsePartition(text: string, document: CaseDocument): Partition;
  caseIssues(document: CaseDocument): CaseIssue[];
  monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>>;
  recording: typeof recordingOf;
}

export type FileIndex = CaseKeys & CaseFields & { bytes: Uint8Array; offsets: RowOffsets };

export function caseFields(document: CaseDocument): CaseFields {
  const fields = new Map<string, readonly FieldInfo[]>();
  for (const target of [...document.targets, ...collections.map(collection => ({ collection }))])
    fields.set(targetKey(target), document.fields(target));
  return { targets: document.targets, fields };
}

/** Only the network view normalizes native line definitions. Keep the solver registry intact. */
export function caseModels(format: string, models: Models) {
  return format === 'andes' && models.get('Line') ? new Models([...models].map(networkModel), models.revision) : models;
}

export async function openDocument(caseReader: CaseReader, file: File, models: Models, sources: readonly File[] = []) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const native = caseFormat(file.name) === 'andes' ? await andesCase(bytes, caseStem(file.name), sources) : undefined;
  const indexed = indexFile(caseReader, native?.bytes ?? bytes, models, native?.defaults);
  return { ...indexed, input: native?.input ?? indexed.index.bytes };
}

/** Open once in the worker. Both views use the same identities, fields and connections. */
export function indexFile(reader: Pick<CaseReader, 'network' | 'readCase'>, bytes: Uint8Array<ArrayBuffer>, models?: Models, outputs?: CaseKeys['outputs']) {
  if (bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) bytes = bytes.subarray(3);
  const { value, offsets } = reader.readCase(bytes);
  const rows = CaseRows.from(value, outputs), document = new CaseDocument(reader.network, rows, models);
  const index = { ...rows.data, bytes, offsets, ...caseFields(document) };
  return { index, document, value };
}

/** A synchronous view of the worker's index over the same immutable file. */
export function indexedDocument(reader: Pick<CaseReader, 'network' | 'readRow'>, index: FileIndex, models?: Models) {
  freeze(index.info);
  const rows = new CaseRows(index, (collection, i) => reader.readRow(index.bytes, index.offsets[collection], i));
  return new CaseDocument(reader.network, rows, models, index);
}
