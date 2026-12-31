import type { TableSort, TableSource } from 'ui';
import type { EntryLabel } from './entries.js';

const searchText = new WeakMap<EntryLabel, string>();
const searchable = (row: EntryLabel) => {
  let text = searchText.get(row);
  if (text === undefined) searchText.set(row, text = `${row.label} ${row.name} ${row.class}`.toLocaleLowerCase());
  return text;
};
/** Whether a row holds every word of `query`. */
export function tableQuery(query: string) {
  const words = query.trim().toLocaleLowerCase().split(/\s+/);
  return (row: EntryLabel) => words.every(word => searchable(row).includes(word));
}

/** Rows searched and sorted by what a column reads. Nothing is read of them until a window asks. */
export function tableSource<T extends EntryLabel>(entries: readonly T[], columns: readonly ((entry: T) => unknown)[]): TableSource {
  const display = (value: unknown) => value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  const collator = new Intl.Collator(undefined, { numeric: true });
  let previous = '';
  let rows = entries;
  let positions: Map<string, number> | undefined;
  function matching(query: string, sort: TableSort | null) {
    const normalized = query.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
    const key = JSON.stringify([normalized, sort]);
    if (key === previous) return rows;
    rows = normalized ? entries.filter(tableQuery(normalized)) : entries;
    if (sort) {
      // Each row is read once, then compared: a number as a number, anything else as the text it shows.
      const read = (sort.column === null ? undefined : columns[sort.column]) ?? ((entry: EntryLabel) => entry.label);
      const order = sort.dir === 'asc' ? 1 : -1;
      rows = rows.map(row => { const value = read(row); return { row, value: typeof value === 'number' ? value : display(value) }; })
        .sort((a, b) => order * (typeof a.value === 'number' && typeof b.value === 'number'
          ? a.value - b.value : collator.compare(String(a.value), String(b.value))))
        .map(({ row }) => row);
    }
    previous = key;
    positions = undefined;
    return rows;
  }
  return {
    window(query, sort, offset, limit) {
      const found = matching(query, sort);
      return {
        total: found.length,
        rows: found.slice(offset, offset + limit).map(row => ({
          key: row.id, label: row.label, cells: columns.map(read => display(read(row))),
        })),
      };
    },
    locate(id, query, sort) {
      const found = matching(query, sort);
      positions ??= new Map(found.map((row, position) => [row.id, position]));
      return positions.get(id) ?? null;
    },
  };
}
