import { nativePayload, portableFile, type CompiledFile } from 'solver/messagepack';
import { named } from 'solver/filenames';
import type { NamedFile } from 'solver';
import { basename, relative, type FileSource } from 'library';

export const studyInputKinds = ['state', 'partition'] as const;
export type StudyInputKind = typeof studyInputKinds[number];

export interface Payload { readonly digest: string; readonly size: number }
export interface Inspection<T> extends Payload { readonly value: T }

/** Solvers use the native payload of each compiled input. */
export function nativeFile(file: CompiledFile, kind: 'case' | StudyInputKind, payload: Payload): NamedFile {
  const data = nativePayload(file, payload.size);
  return { name: payload.digest + '.' + kind + '.msgpack', open: () => data };
}

/** A single lazy read shared by inspection, download and every run that uses this input. */
export interface StudyInput<K extends StudyInputKind> {
  readonly kind: K;
  readonly path: string;
  readonly stem: string;
  inspect<T>(read: (file: CompiledFile, signal: AbortSignal) => Promise<Inspection<T>>, signal: AbortSignal): Promise<T>;
  solverFile(): NamedFile;
  /** How a solver file beside its case names it. */
  readonly reference: string;
  open(signal?: AbortSignal): Promise<File>;
  discard(): void;
}

export function studyInput<K extends StudyInputKind>(kind: K, source: FileSource, path: string, casePath = ''): StudyInput<K> {
  const file = basename(path);
  const stem = named(file)?.stem ?? file;
  let cached: CompiledFile | undefined, prepared: NamedFile | undefined;
  let pending: { controller: AbortController; readers: number; data: Promise<CompiledFile> } | undefined;

  async function load(signal?: AbortSignal) {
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
    kind, path, stem,
    async open(signal) { return portableFile(await load(signal)); },
    discard() { cached = prepared = undefined; },
    async inspect(read, signal) {
      const file = await load(signal);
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
