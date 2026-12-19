import { named } from 'solver/filenames';
import type { NamedFile } from 'solver';
import { basename, relative, type FileSource } from 'library';

export const studyInputKinds = ['state', 'partition'] as const;
export type StudyInputKind = typeof studyInputKinds[number];

export interface Payload { readonly digest: string; readonly size: number }
export interface Inspection<T> extends Payload { readonly value: T }

/** All three GridKit inputs are the final binary field of the portable file. */
export function nativeFile(file: File, kind: 'case' | StudyInputKind, payload: Payload): NamedFile {
  const data = file.slice(file.size - payload.size, file.size, 'application/msgpack');
  return { name: payload.digest + '.' + kind + '.msgpack', open: () => data };
}

/** A single lazy read shared by inspection, download and every run that uses this input. */
export interface StudyInput<K extends StudyInputKind> {
  readonly kind: K;
  readonly path: string;
  readonly stem: string;
  inspect<T>(read: (file: File, signal: AbortSignal) => Promise<Inspection<T>>, signal: AbortSignal): Promise<T>;
  solverFile(): NamedFile;
  /** How a solver file beside its case names it. */
  readonly reference: string;
  open(signal?: AbortSignal): Promise<File>;
  discard(): void;
}

export function studyInput<K extends StudyInputKind>(kind: K, source: FileSource, path: string, casePath = ''): StudyInput<K> {
  const file = basename(path);
  const stem = named(file)?.stem ?? file;
  let cached: File | undefined, prepared: NamedFile | undefined;
  let pending: { controller: AbortController; readers: number; data: Promise<File> } | undefined;

  async function open(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (cached) return cached;
    if (!pending) {
      const controller = new AbortController();
      pending = { controller, readers: 0, data: source.read(path, { signal: controller.signal }) };
    }
    const read = pending;
    read.readers++;
    // A download can still need the bytes after the selection changes.
    const abort = () => {
      if (--read.readers === 0 && pending === read) {
        pending = undefined;
        read.controller.abort();
      }
    };
    signal?.addEventListener('abort', abort, { once: true });
    try {
      const bytes = await read.data;
      signal?.throwIfAborted();
      return cached = bytes;
    } finally {
      signal?.removeEventListener('abort', abort);
      if (pending === read) pending = undefined;
    }
  }

  return {
    kind, path, stem, open,
    discard() { cached = prepared = undefined; },
    async inspect(read, signal) {
      const file = await open(signal);
      signal.throwIfAborted();
      const result = await read(file, signal);
      signal.throwIfAborted();
      prepared = nativeFile(file, kind, result);
      return result.value;
    },
    solverFile() {
      if (!prepared) throw new Error('Open ' + file + ' with the case.');
      return prepared;
    },
    reference: relative(casePath, path),
  };
}
