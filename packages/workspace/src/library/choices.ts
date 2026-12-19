import type { LibraryCase, LibraryFile } from 'library';

const lower = (text: string) => text.toLocaleLowerCase();

type InputKind = 'State' | 'Partition';

/** Distinguish files by their case-relative stem in the library and case menu. */
export const inputName = (file: { readonly stem: string }, base: string, kind: InputKind) =>
  file.stem === base ? 'Default ' + kind : file.stem.startsWith(base + '.') ? file.stem.slice(base.length + 1) : file.stem;

/** A query's words, as library search reads them. */
export const wordsOf = (query: string) => lower(query.trim()).split(/\s+/).filter(Boolean);

const matchesInput = (files: readonly LibraryFile[], stem: string, kind: InputKind, word: string) =>
  files.some(file => wordsOf(inputName(file, stem, kind)).some(part => part.startsWith(word)));

/** Whether every word occurs in the case's name, its folder or a state or partition name. */
export const matches = (entry: LibraryCase, words: readonly string[]) => words.every(word =>
  lower(entry.stem).includes(word) || lower(entry.folder).includes(word) ||
  matchesInput(entry.states, entry.stem, 'State', word) || matchesInput(entry.partitions, entry.stem, 'Partition', word));

/** The cases of each folder, in the order given. */
export function grouped(cases: readonly LibraryCase[]): { readonly folder: string; readonly cases: readonly LibraryCase[] }[] {
  const groups = new Map<string, LibraryCase[]>();
  for (const entry of cases) (groups.get(entry.folder) ?? groups.set(entry.folder, []).get(entry.folder)!).push(entry);
  return [...groups].map(([folder, cases]) => ({ folder, cases }));
}

/** A size as people read one. */
export function sizeOf(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB'], step = Math.min(units.length - 1, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1000)));
  const value = bytes / 1000 ** step;
  return `${value < 10 && step ? value.toFixed(1) : Math.round(value)} ${units[step]}`;
}
