import type { NamedFile } from '../solver.js';
import type { Channel, WantedOutput } from './recording.js';
import type { ElementRef } from './case.js';
import type { State, StateIssue } from './state.js';
import type { Partition } from './partition.js';
import { collections, freeze, type Bus, type Case, type Collection, type Device, type Signal } from './case.js';
import { CaseRows, IndexedCase, type CaseKeys, type CaseDocument, type CaseFields } from './document.js';
import { targetKey, type FieldInfo } from './fields.js';
import type { NetworkModel } from './connections.js';
import type { Models } from './models.js';

export type RowOffsets = Record<Collection, Uint32Array>;
export interface ReadinessIssue { readonly field: string; readonly message: string }
export interface CaseIssue extends ReadinessIssue { readonly ref: ElementRef | null }

export interface CaseReader {
  parseState(text: string): State;
  stateIssues(document: CaseDocument, state: State): StateIssue[];
  offlineDevices(state: State): readonly string[];
  parsePartition(text: string, document: CaseDocument): Partition;
  caseIssues(document: CaseDocument): CaseIssue[];
  monitoredOutputs(document: CaseDocument): ReadonlyMap<string, ReadonlySet<string>>;
  compile(document: CaseDocument, wanted: readonly WantedOutput[]): { channels: readonly Channel[]; file: NamedFile };
  readonly network: NetworkModel;
  readCase(text: string): { value: Case; offsets: RowOffsets };
  readRow(text: string, offsets: Uint32Array, index: number, collection: Collection): Bus | Device | Signal;
}

export interface FileIndex extends CaseKeys, CaseFields { readonly offsets: RowOffsets }

export function caseFields(document: CaseDocument): CaseFields {
  const fields = new Map<string, readonly FieldInfo[]>();
  for (const target of [...document.targets, ...collections.map(collection => ({ collection }))])
    fields.set(targetKey(target), document.fields(target));
  return { targets: document.targets, fields };
}

/** Open a validated file in a worker, keeping offsets for on-demand inspection on its page. */
export function indexFile(reader: Pick<CaseReader, 'network' | 'readCase'>, text: string, models: Models | null) {
  const { value, offsets } = reader.readCase(text);
  const rows = CaseRows.from(value), document = new IndexedCase(reader.network, rows, models);
  const index: FileIndex = { ...rows.data, offsets, ...caseFields(document) };
  return { index, document };
}

/** A synchronous view of the worker's index over the same immutable file. Rows decode only when inspected. */
export function indexedDocument(reader: Pick<CaseReader, 'network' | 'readRow'>, text: string, index: FileIndex, models: Models | null) {
  freeze(index.info);
  freeze(index.targets);
  for (const fields of index.fields.values()) freeze(fields);
  const rows = new CaseRows(index, (collection, i) => reader.readRow(text, index.offsets[collection], i, collection));
  return {
    document: new IndexedCase(reader.network, rows, models, index),
    bind(models: Models | null, metadata: CaseFields): CaseDocument {
      freeze(metadata.targets);
      for (const fields of metadata.fields.values()) freeze(fields);
      return new IndexedCase(reader.network, rows, models, metadata);
    },
  };
}
