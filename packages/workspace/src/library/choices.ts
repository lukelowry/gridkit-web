import type { Library, LibraryCase } from '@gridkit/library';
import { geographyFilename, geographyFolder, naturalEarth } from '@gridkit/library/geography';

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const lower = (text: string) => text.toLocaleLowerCase();

/** The bundled state has the same stem as its case. Local imports keep their distinguishing names. */
export const stateName = (state: { readonly stem: string }, base: string) =>
  state.stem === base ? 'Default State' : state.stem.startsWith(base + '.') ? state.stem.slice(base.length + 1) : state.stem;

/** Cases as the library shows them: by folder, the root's first, then by name, each in natural order. */
export const sorted = (cases: Iterable<LibraryCase<'states'>>): readonly LibraryCase<'states'>[] =>
  [...cases].sort((a, b) => order.compare(a.folder, b.folder) || order.compare(a.stem, b.stem));

/** A query's words, as library search reads them. */
export const wordsOf = (query: string) => lower(query.trim()).split(/\s+/).filter(Boolean);

/** Whether every word occurs in the case's name, its folder or a state name. */
export const matches = (entry: LibraryCase<'states'>, words: readonly string[]) => words.every(word =>
  lower(entry.stem).includes(word) || lower(entry.folder).includes(word) ||
  entry.states.some(file => wordsOf(stateName(file, entry.stem)).some(part => part.startsWith(word))));

/** Favorite cases in manifest order. */
export function favoritesIn(cases: readonly LibraryCase<'states'>[], paths: readonly string[]): LibraryCase<'states'>[] {
  const byPath = new Map(cases.map(entry => [entry.path, entry]));
  return paths.flatMap(path => byPath.get(path) ?? []);
}

/** The cases of each folder, in the order given. */
export function grouped(cases: readonly LibraryCase<'states'>[]): { readonly folder: string; readonly cases: readonly LibraryCase<'states'>[] }[] {
  const groups = new Map<string, LibraryCase<'states'>[]>();
  for (const entry of cases) (groups.get(entry.folder) ?? groups.set(entry.folder, []).get(entry.folder)!).push(entry);
  return [...groups].map(([folder, cases]) => ({ folder, cases }));
}

/** A size as people read one. */
export function sizeOf(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB'], step = Math.min(units.length - 1, Math.floor(Math.log(Math.max(bytes, 1)) / Math.log(1000)));
  const value = bytes / 1000 ** step;
  return `${value < 10 && step ? value.toFixed(1) : Math.round(value)} ${units[step]}`;
}

/** Additional PMTiles files selectable from the connected library. */
export async function geographyFiles(library: Library, signal: AbortSignal): Promise<string[]> {
  const entries = await library.list(geographyFolder, signal);
  return entries.filter(item => !item.folder && geographyFilename.test(item.name) && geographyFolder + item.name !== naturalEarth.path)
    .map(item => item.name).sort(order.compare);
}
