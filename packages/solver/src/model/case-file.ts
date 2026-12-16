import type { Models } from './models.js';
import type { NamedFile } from '../solver.js';
import type { Channel, WantedOutput } from './recording.js';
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
  readCase(text: string): { value: Case; offsets: RowOffsets };
  readRow(text: string, offsets: Uint32Array, index: number): Bus | Device | Signal;
  readonly state: StateReader;
  parsePartition(text: string, document: CaseDocument): Partition;
  caseIssues(document: CaseDocument): CaseIssue[];
  monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>>;
  compile(document: CaseDocument, wanted: readonly WantedOutput[]): { channels: readonly Channel[]; file: NamedFile };
}

export type FileIndex = CaseKeys & CaseFields & { offsets: RowOffsets };

export function caseFields(document: CaseDocument): CaseFields {
  const fields = new Map<string, readonly FieldInfo[]>();
  for (const target of [...document.targets, ...collections.map(collection => ({ collection }))])
    fields.set(targetKey(target), document.fields(target));
  return { targets: document.targets, fields };
}

/** Open once in the worker. Both views use the same identities, fields and connections. */
export function indexFile(reader: Pick<CaseReader, 'network' | 'readCase'>, text: string, models?: Models) {
  const { value, offsets } = reader.readCase(text);
  const rows = CaseRows.from(value), document = new CaseDocument(reader.network, rows, models);
  const index: FileIndex = { ...rows.data, offsets, ...caseFields(document) };
  return { index, document };
}

/** A synchronous view of the worker's index over the same immutable file. */
export function indexedDocument(reader: Pick<CaseReader, 'network' | 'readRow'>, text: string, index: FileIndex, models?: Models) {
  freeze(index.info);
  const rows = new CaseRows(index, (collection, i) => reader.readRow(text, index.offsets[collection], i));
  return new CaseDocument(reader.network, rows, models, index);
}
