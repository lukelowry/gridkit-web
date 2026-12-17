import { basename, relative, type Library } from 'library';

export const studyInputKinds = ['state', 'partition'] as const;
export type StudyInputKind = typeof studyInputKinds[number];

/** The first 64 bits of the bytes' SHA-256: a name, not a checksum. */
export async function fileTag(bytes: Blob) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer()));
  return Array.from(hash.subarray(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
}

/** A single lazy read shared by inspection, download and every run that uses this input. */
export interface StudyInput<K extends StudyInputKind> {
  readonly kind: K;
  readonly path: string;
  readonly stem: string;
  /**
   * Its name for a solver: readable, and the same wherever the same bytes are, so a solver still holding them, from this page or
   * an earlier one, is not sent them again.
   */
  name(): Promise<string>;
  /** How a solver file beside its case names it. */
  readonly reference: string;
  open(): Promise<File>;
}

export function studyInput<K extends StudyInputKind>(kind: K, library: Library, path: string, casePath = ''): StudyInput<K> {
  const suffix = '.' + kind + '.json', file = basename(path);
  const stem = file.endsWith(suffix) ? file.slice(0, -suffix.length) : file;
  const plain = stem.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 128 - suffix.length - 17) || kind;
  const open = once(() => library.read(path));
  return {
    kind, path, stem, open,
    // A solver keeps only plain names: letters and digits first, then those, dots, dashes and underscores.
    name: once(async () => `${plain}.${await fileTag(await open())}${suffix}`),
    reference: relative(casePath, path),
  };
}

/** What `make` gives, kept once it is given: a failure is tried again when next asked. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | undefined;
  return () => kept ??= make().catch((cause: unknown) => { kept = undefined; throw cause; });
}
