import { named, type LibraryCase, type LibraryFile } from '@gridkit/library';

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const lower = (text: string) => text.toLocaleLowerCase();

/** A file's name beside the case named `base`: `fallback` for the case's own, else what qualifies the case's name, else its stem. */
export const qualifier = (stem: string, base: string, fallback: string) =>
  stem === base ? fallback : stem.startsWith(`${base}.`) ? stem.slice(base.length + 1) : stem;

/** What the open case's runs start from, named beside its file `caseFile`: a state, or a flat start without one. */
export const stateName = (state: { readonly stem: string } | null, caseFile: string) =>
  state ? qualifier(state.stem, named(caseFile)?.stem ?? '', 'Saved state') : 'Flat start';

/** Cases as the library shows them: by folder, the root's first, then by name, each in natural order. */
export const sorted = (cases: Iterable<LibraryCase>): readonly LibraryCase[] =>
  [...cases].sort((a, b) => order.compare(a.folder, b.folder) || order.compare(a.stem, b.stem));

/** A query's words, as library search reads them. */
export const wordsOf = (query: string) => lower(query.trim()).split(/\s+/).filter(Boolean);

/** Whether every word occurs in the case's name, its folder or a state name. */
export const matches = (entry: LibraryCase, words: readonly string[]) => words.every(word =>
  [entry.stem, entry.folder, ...entry.states.map(file => file.stem)].some(text => lower(text).includes(word)));

/** The state named in the query, or the first state of the case. */
export function preferred(entry: LibraryCase, words: readonly string[]): LibraryFile | null {
  const asked = words.filter(word => !lower(entry.stem).includes(word) && !lower(entry.folder).includes(word));
  return entry.states.find(file => asked.some(word => lower(file.stem).includes(word))) ?? entry.states[0] ?? null;
}

/** Favorite cases in manifest order. */
export function favoritesIn(cases: readonly LibraryCase[], paths: readonly string[]): LibraryCase[] {
  const byPath = new Map(cases.map(entry => [entry.path, entry]));
  return paths.flatMap(path => byPath.get(path) ?? []);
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
