import { collections, stateRow, type CaseDocument, type Connection, type JsonObject, type RowAddress, type StateRows } from 'formats';

/** What a table reads of an element. */
export type CellReader = (row: RowAddress) => unknown;

/** What reads a column of the case or of a state by its key, on the page and in the worker alike. */
export function cellReaders(document: CaseDocument, state: StateRows | null): (key: string) => CellReader {
  // A row's cells are read one after another: its state is decoded once for all of them.
  let last: RowAddress | undefined, given: JsonObject | undefined;
  const stateOf = (row: RowAddress) => {
    if (last?.index !== row.index || last.collection !== row.collection) { last = row; given = state ? stateRow(state, row) : undefined; }
    return given;
  };
  return key => {
    if (key === 'id') return ({ collection, index }) => document.identifiers(collection)[index];
    if (key === 'name') return ({ collection, index }) => document.names(collection)[index] ?? '';
    if (key === 'class') return ({ collection, index }) => document.classes(collection)[index];
    if (key.startsWith('state.')) { const field = key.slice('state.'.length); return row => stateOf(row)?.[field]; }
    const readers = new Map(collections.map(collection => [collection, document.reader(collection, key)]));
    const read: CellReader = ({ collection, index }) => readers.get(collection)!(index);
    // A connection reads as the number of what it connects to.
    return key.startsWith('ports.') ? row => { const end = read(row) as Connection | undefined; return end === undefined ? undefined : document.number(end); } : read;
  };
}
/** Whether reading the column `key` decodes the case's rows. */
export const decodes = (key: string) => key !== 'id' && key !== 'name' && key !== 'class' && !key.startsWith('state.');
/** What a cell shows of a value. */
export const cellText = (value: unknown) => value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
