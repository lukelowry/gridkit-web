import type { CaseInput, LibraryCase } from 'library';

const lower = (text: string) => text.toLocaleLowerCase();
export const inputLabels: Readonly<Record<CaseInput, string>> = { state: 'State', partition: 'Partition' };

/** An input of the case `stem` by what sets it apart from the case's others. */
export const inputName = (file: { readonly stem: string }, stem: string, kind: CaseInput) =>
  file.stem === stem ? 'Default ' + inputLabels[kind] : file.stem.startsWith(stem + '.') ? file.stem.slice(stem.length + 1) : file.stem;

/** A query's words, as library search reads them. */
export const wordsOf = (query: string) => lower(query.trim()).split(/\s+/).filter(Boolean);
/** Whether every word occurs in the case's name or folder, or begins one of an input's name. */
export const matches = ({ stem, folder, inputs }: LibraryCase, words: readonly string[]) => words.every(word =>
  lower(stem).includes(word) || lower(folder).includes(word) || (Object.keys(inputs) as CaseInput[]).some(kind =>
    inputs[kind].some(file => wordsOf(inputName(file, stem, kind)).some(part => part.startsWith(word)))));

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
