import type { CompiledFile } from 'solver/messagepack';

export interface Reading {
  readonly signal?: AbortSignal | undefined;
  readonly progress?: ((received: number) => void) | undefined;
}

export interface FileSource {
  read(path: string, options?: Reading): Promise<CompiledFile>;
}

export interface Library extends FileSource {
  list(signal?: AbortSignal): Promise<Catalog>;
}

export interface Catalog {
  readonly cases: readonly LibraryCase[];
  readonly favorites: readonly LibraryCase[];
  readonly collections: readonly { label: string; cases: readonly LibraryCase[] }[];
}

export interface LibraryFile {
  readonly path: string;
  readonly stem: string;
  readonly size: number;
}

export interface LibraryCase extends LibraryFile {
  readonly folder: string;
  readonly states: readonly LibraryFile[];
  readonly partitions: readonly LibraryFile[];
}

export class LibraryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; this.name = 'LibraryError'; }
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function caseEntry(file: LibraryFile, folder: string) {
  return { ...file, folder, states: [] as LibraryFile[], partitions: [] as LibraryFile[] };
}

export function sortedCases(cases: ReturnType<typeof caseEntry>[]): LibraryCase[] {
  for (const entry of cases) {
    const compare = (a: LibraryFile, b: LibraryFile) =>
      Number(b.stem === entry.stem) - Number(a.stem === entry.stem) || order.compare(a.stem, b.stem);
    entry.states.sort(compare);
    entry.partitions.sort(compare);
  }
  return cases.sort((a, b) => order.compare(a.folder, b.folder) || order.compare(a.stem, b.stem));
}
