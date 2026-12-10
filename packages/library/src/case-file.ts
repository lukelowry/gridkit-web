import { collections, freeze, readCase, readRow, type RowOffsets } from './case.js';
import { CaseRows, IndexedCase, type CaseKeys, type CaseDocument, type Catalog } from './document.js';
import { targetKey, type FieldInfo } from './fields.js';
import type { Models } from './models.js';

export interface FileIndex extends CaseKeys, Catalog { readonly offsets: RowOffsets }

export function catalogOf(document: CaseDocument): Catalog {
  const fields = new Map<string, readonly FieldInfo[]>();
  for (const target of [...document.targets, ...collections.map(collection => ({ collection }))])
    fields.set(targetKey(target), document.fields(target));
  return { targets: document.targets, fields };
}

/** Open a validated file in a worker, keeping offsets for on-demand inspection on its page. */
export function indexFile(text: string, models: Models | null) {
  const { value, offsets } = readCase(text, true);
  const rows = CaseRows.from(value), document = new IndexedCase(rows, models);
  const index: FileIndex = { ...rows.data, offsets: offsets!, ...catalogOf(document) };
  return { index, document };
}

/** A synchronous view of the worker's index over the same immutable file. Rows decode only when inspected. */
export function indexedDocument(text: string, index: FileIndex, models: Models | null) {
  freeze(index.info);
  freeze(index.extra);
  freeze(index.targets);
  for (const fields of index.fields.values()) freeze(fields);
  const rows = new CaseRows(index, (collection, i) => readRow(text, index.offsets[collection], i));
  return {
    document: new IndexedCase(rows, models, index),
    bind(models: Models | null, catalog: Catalog): CaseDocument {
      freeze(catalog.targets);
      for (const fields of catalog.fields.values()) freeze(fields);
      return new IndexedCase(rows, models, catalog);
    },
  };
}

export type { Catalog } from './document.js';
