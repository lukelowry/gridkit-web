import { named, type InputKind } from 'formats';

export interface Reading {
  readonly signal?: AbortSignal | undefined;
  /** Hears how many bytes have arrived. */
  readonly progress?: ((received: number) => void) | undefined;
}

/** A case, or an input of one, wherever it is stored. */
export interface LibraryFile {
  readonly name: string;
  readonly stem: string;
  readonly size: number;
  /** How a solver file beside its case names it. */
  readonly reference: string;
  /** Whether a solver file beside its case means this file by `reference`. */
  is(reference: string): boolean;
  /** Its bytes, where the page has read them. */
  readonly file?: File | undefined;
  open(reading?: Reading): Promise<File>;
}

export type CaseInput = Exclude<InputKind, 'case'>;

export interface LibraryCase extends LibraryFile {
  readonly folder: string;
  readonly inputs: Readonly<Record<CaseInput, readonly LibraryFile[]>>;
}

export interface Catalog {
  readonly cases: readonly LibraryCase[];
  readonly favorites: readonly LibraryCase[];
  readonly collections: readonly { label: string; cases: readonly LibraryCase[] }[];
}

export interface Library { list(signal?: AbortSignal): Promise<Catalog> }

export class LibraryError extends Error {
  readonly code: string;
  constructor(code: string, message: string) { super(message); this.code = code; this.name = 'LibraryError'; }
}

/** `reference` with its dots resolved, so two spellings of one file compare equal. */
function plain(reference: string) {
  const parts: string[] = [];
  for (const part of reference.split('/')) {
    if (part === '..' && parts.length && parts.at(-1) !== '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** The file a solver file beside its case names `reference`. */
export function libraryFile(reference: string, size: number, open: LibraryFile['open'], file?: File): LibraryFile {
  const name = reference.slice(reference.lastIndexOf('/') + 1);
  return { name, stem: named(name)?.stem ?? name, size, reference, is: other => plain(other) === plain(reference), open, file };
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The case `file`, whose inputs are added until it is listed. */
export const caseEntry = (file: LibraryFile, folder: string) =>
  ({ ...file, folder, inputs: { state: [] as LibraryFile[], partition: [] as LibraryFile[] } });

/** Cases by folder and name, each with the inputs of its own name first. */
export function sortedCases(cases: ReturnType<typeof caseEntry>[]): LibraryCase[] {
  for (const { stem, inputs } of cases) for (const files of Object.values(inputs))
    files.sort((a, b) => Number(b.stem === stem) - Number(a.stem === stem) || order.compare(a.stem, b.stem));
  return cases.sort((a, b) => order.compare(a.folder, b.folder) || order.compare(a.stem, b.stem));
}
