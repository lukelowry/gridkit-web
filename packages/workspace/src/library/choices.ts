import type { Library, LibraryCase, LibraryConfig, LibraryFile } from '@gridkit/library';
import { geographyFilename, geographyFolder, naturalEarth } from '@gridkit/library/geography';

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const lower = (text: string) => text.toLocaleLowerCase();

type InputKind = 'State' | 'Partition';

/** Distinguish files by their case-relative stem in the library and case menu. */
export const inputName = (file: { readonly stem: string }, base: string, kind: InputKind) =>
  file.stem === base ? 'Default ' + kind : file.stem.startsWith(base + '.') ? file.stem.slice(base.length + 1) : file.stem;

/** Cases as the library shows them: by folder, the root's first, then by name, each in natural order. */
export const sorted = (cases: Iterable<LibraryCase>): readonly LibraryCase[] =>
  [...cases].sort((a, b) => order.compare(a.folder, b.folder) || order.compare(a.stem, b.stem));

/** A query's words, as library search reads them. */
export const wordsOf = (query: string) => lower(query.trim()).split(/\s+/).filter(Boolean);

const matchesInput = (files: readonly LibraryFile[], stem: string, kind: InputKind, word: string) =>
  files.some(file => wordsOf(inputName(file, stem, kind)).some(part => part.startsWith(word)));

/** Whether every word occurs in the case's name, its folder or a state or partition name. */
export const matches = (entry: LibraryCase, words: readonly string[]) => words.every(word =>
  lower(entry.stem).includes(word) || lower(entry.folder).includes(word) ||
  matchesInput(entry.states, entry.stem, 'State', word) || matchesInput(entry.partitions, entry.stem, 'Partition', word));

/** Resolve all lists against the same inventory. A local checkout may have only some cases. */
export function caseLists(cases: readonly LibraryCase[], config: LibraryConfig) {
  if (!config.favorites && !config.collections) return { favorites: [], collections: [] };
  const byPath = new Map(cases.map(entry => [entry.path, entry]));
  const resolve = (paths: readonly string[]) => paths.flatMap(path => byPath.get(path) ?? []);
  const collections = Object.entries(config.collections ?? {}).map(([label, paths]) => ({ label, cases: resolve(paths) }));
  return { favorites: resolve(config.favorites ?? []), collections: collections.filter(group => group.cases.length) };
}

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

/** Additional PMTiles files selectable from the connected library. */
export async function geographyFiles(library: Library, signal: AbortSignal): Promise<string[]> {
  const entries = await library.inventory(signal);
  return entries.flatMap(({ path }) => {
    if (!path.startsWith(geographyFolder) || path === naturalEarth.path) return [];
    const name = path.slice(geographyFolder.length);
    return geographyFilename.test(name) ? [name] : [];
  }).sort(order.compare);
}
