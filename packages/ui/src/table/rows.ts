import { targetKey, type FieldInfo, type ElementTarget } from '@gridkit/library';
import { collectionLabel, type Entry } from '../domain/entries.js';
import type { TableColumn, TableSort, TableSource } from '../ui/table.js';

/** A column of an element table: how it shows, and what it reads of each element. */
export interface ElementColumn extends TableColumn {
  readonly field?: FieldInfo;
  readonly availableOnly?: boolean;
  read(entry: Entry): unknown;
}
/** What a table shows of one class's elements. */
export type Columns = (target: ElementTarget) => readonly ElementColumn[];

const name: ElementColumn = { key: 'name', label: 'Name', width: 220, read: entry => entry.name };
/** What a table shows of every class: each element's class, and its name. */
export const columns: readonly ElementColumn[] = [{ key: 'class', label: 'Class', width: 156, read: entry => entry.class }, name];
export const entryColumns: readonly ElementColumn[] = [name];

/** What a table shows of `entries`: of one class, their names where any has one, then what `of` reads; of every class, `columns`. */
export const columnsOf = (named: boolean, target: ElementTarget | null, of: Columns): readonly ElementColumn[] =>
  target ? [...named ? [name] : [], ...of(target)] : columns;

export interface EntryChoices<T extends Entry = Entry> {
  readonly byId: ReadonlyMap<string, T>;
  readonly source: TableSource;
}
/** Shared by pickers; build once for each version of their available entries. */
export function entryChoices<T extends Entry>(entries: readonly T[]): EntryChoices<T> {
  return { byId: new Map(entries.map(entry => [entry.id, entry])), source: tableSource(entries, entryColumns) };
}

type ClassMember = Pick<Entry, 'collection' | 'class' | 'name'>;
export function classesOf(entries: Iterable<ClassMember>) {
  const groups = new Map<string, { entry: ClassMember; count: number; named: boolean }>();
  const names = new Map<string, number>();
  for (const entry of entries) {
    const key = targetKey(entry), group = groups.get(key);
    if (group) { group.count++; group.named ||= !!entry.name; }
    else {
      groups.set(key, { entry, count: 1, named: !!entry.name });
      names.set(entry.class, (names.get(entry.class) ?? 0) + 1);
    }
  }
  return [...groups].map(([key, { entry, count, named }]) => ({ key, label: entry.class, count, named,
    collection: entry.collection,
    display: names.get(entry.class)! > 1 ? `${entry.class} (${collectionLabel[entry.collection]})` : entry.class,
  })).sort((a, b) => a.label.localeCompare(b.label));
}

const searchText = new WeakMap<Entry, string>();
const searchable = (row: Entry) => {
  let text = searchText.get(row);
  if (text === undefined) searchText.set(row, text = `${row.label} ${row.name} ${row.class}`.toLocaleLowerCase());
  return text;
};

export function tableQuery(query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/);
  return (row: Entry) => words.every(word => searchable(row).includes(word));
}

/**
 * The rows a table shows: searched, sorted by what a column reads, and located on demand, so a new version of the entries costs
 * nothing until read.
 */
export function tableSource(entries: readonly Entry[], shown: readonly ElementColumn[] = columns): TableSource {
  const display = (value: unknown) => value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const collator = new Intl.Collator(undefined, { numeric: true });
  let previous = '';
  let rows = entries;
  let positions: Map<string, number> | undefined;
  function matching(query: string, sort: TableSort | null) {
    const normalized = query.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
    const key = JSON.stringify([normalized, sort]);
    if (key !== previous) {
      rows = normalized ? entries.filter(tableQuery(normalized)) : entries;
      if (sort) {
        // Each row is read once, then compared: a number as a number, anything else as the text it shows.
        const read = (sort.column === null ? undefined : shown[sort.column]?.read) ?? ((entry: Entry) => entry.label);
        const order = sort.dir === 'asc' ? 1 : -1;
        rows = rows.map(row => { const value = read(row); return { row, value: typeof value === 'number' ? value : display(value) }; })
          .sort((a, b) => order * (typeof a.value === 'number' && typeof b.value === 'number'
            ? a.value - b.value : collator.compare(String(a.value), String(b.value))))
          .map(({ row }) => row);
      }
      previous = key;
      positions = undefined;
    }
    return rows;
  }
  return {
    window(query, sort, offset, limit) {
      const found = matching(query, sort);
      return {
        total: found.length,
        rows: found.slice(offset, offset + limit).map(row => ({
          key: row.id, label: row.label, cells: shown.map(column => display(column.read(row))),
        })),
      };
    },
    locate(index, query, sort) {
      const found = matching(query, sort);
      positions ??= new Map(found.map((row, position) => [row.id, position]));
      return positions.get(index) ?? null;
    },
  };
}
