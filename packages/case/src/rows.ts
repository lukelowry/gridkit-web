import type { TableSort } from 'ui';
import { cellText } from './cells.js';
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

const collator = new Intl.Collator(undefined, { numeric: true });
/** The places of the entries a search leaves, sorted by what `read` gives of each: a number as a number, anything else as the text it shows, and what shows nothing last. */
export function orderOf(entries: readonly EntryLabel[], query: string, dir: TableSort['dir'] = 'asc', read?: (place: number) => unknown) {
  const matches = query.trim() ? tableQuery(query) : () => true, places: number[] = [];
  entries.forEach((entry, place) => { if (matches(entry)) places.push(place); });
  if (!read) return Uint32Array.from(places);
  const order = dir === 'asc' ? 1 : -1, filled: { readonly place: number; readonly value: string | number }[] = [], blank: number[] = [];
  for (const place of places) {
    const given = read(place), value = typeof given === 'number' ? given : cellText(given);
    if (value === '' || Number.isNaN(value)) blank.push(place); else filled.push({ place, value });
  }
  filled.sort((a, b) => order * (typeof a.value === 'number' && typeof b.value === 'number'
    ? a.value - b.value : collator.compare(String(a.value), String(b.value))));
  return Uint32Array.from([...filled.map(({ place }) => place), ...blank]);
}
