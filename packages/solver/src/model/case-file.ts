import { collections, freeze, type Bus, type Case, type Collection, type Device, type Signal } from './case.js';
import { CaseRows, IndexedCase, type CaseKeys, type CaseDocument, type Catalog } from './document.js';
import { targetKey, type FieldInfo } from './fields.js';
import type { NetworkModel } from './connections.js';
import type { Models } from './models.js';

export type RowOffsets = Record<Collection, Uint32Array>;
export interface CaseReader {
  readonly network: NetworkModel;
  readCase(text: string): { value: Case; offsets: RowOffsets };
  readRow(text: string, offsets: Uint32Array, index: number, collection: Collection): Bus | Device | Signal;
}

export interface FileIndex extends CaseKeys, Catalog { readonly offsets: RowOffsets }

export function catalogOf(document: CaseDocument): Catalog {
  const fields = new Map<string, readonly FieldInfo[]>();
  for (const target of [...document.targets, ...collections.map(collection => ({ collection }))])
    fields.set(targetKey(target), document.fields(target));
  return { targets: document.targets, fields };
}

/** Open a validated file in a worker, keeping offsets for on-demand inspection on its page. */
export function indexFile({ network, readCase }: CaseReader, text: string, models: Models | null) {
  const { value, offsets } = readCase(text);
  const rows = CaseRows.from(value), document = new IndexedCase(network, rows, models);
  const index: FileIndex = { ...rows.data, offsets, ...catalogOf(document) };
  return { index, document };
}

/** A synchronous view of the worker's index over the same immutable file. Rows decode only when inspected. */
export function indexedDocument({ network, readRow }: CaseReader, text: string, index: FileIndex, models: Models | null) {
  freeze(index.info);
  freeze(index.targets);
  for (const fields of index.fields.values()) freeze(fields);
  const rows = new CaseRows(index, (collection, i) => readRow(text, index.offsets[collection], i, collection));
  return {
    document: new IndexedCase(network, rows, models, index),
    bind(models: Models | null, catalog: Catalog): CaseDocument {
      freeze(catalog.targets);
      for (const fields of catalog.fields.values()) freeze(fields);
      return new IndexedCase(network, rows, models, catalog);
    },
  };
}

export type { Catalog } from './document.js';
