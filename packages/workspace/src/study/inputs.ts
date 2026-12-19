import { isPacked, named } from 'solver/filenames';
import type { NamedFile } from 'solver';
import { basename, relative, type FileSource } from 'library';

export const studyInputKinds = ['state', 'partition'] as const;
export type StudyInputKind = typeof studyInputKinds[number];

/** The first 64 bits of the bytes' SHA-256: a name, not a checksum. */
export async function fileTag(bytes: Blob | Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes instanceof Blob ? await bytes.arrayBuffer() : bytes));
  return Array.from(hash.subarray(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
}

export interface Inspection<T> { readonly tag: string; readonly value: T }

/** A single lazy read shared by inspection, download and every run that uses this input. */
export interface StudyInput<K extends StudyInputKind> {
  readonly kind: K;
  readonly path: string;
  readonly stem: string;
  /** Content-based names allow the solver to reuse previously uploaded inputs. */
  name(): Promise<string>;
  inspect<T>(read: (file: File, signal: AbortSignal) => Promise<Inspection<T>>, signal: AbortSignal): Promise<T>;
  solverFile(json: (tag: string, file: File) => Promise<Blob>): Promise<NamedFile>;
  /** How a solver file beside its case names it. */
  readonly reference: string;
  open(signal?: AbortSignal): Promise<File>;
  discard(): void;
}

export function studyInput<K extends StudyInputKind>(kind: K, source: FileSource, path: string, casePath = ''): StudyInput<K> {
  const suffix = '.' + kind + '.json', file = basename(path);
  const stem = named(file)?.stem ?? file;
  const plain = stem.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 128 - suffix.length - 17) || kind;
  let cached: File | undefined, tag: Promise<string> | undefined, converted: Promise<Blob> | undefined;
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

  async function identity() {
    const file = await open();
    tag ??= fileTag(file).catch(cause => { tag = undefined; throw cause; });
    const key = await tag;
    return { file, key, name: `${plain}.${key}${suffix}` };
  }

  return {
    kind, path, stem, open,
    discard() { cached = tag = converted = undefined; },
    async inspect(read, signal) {
      const file = await open(signal);
      signal.throwIfAborted();
      const result = await read(file, signal);
      signal.throwIfAborted();
      tag = Promise.resolve(result.tag);
      return result.value;
    },
    async solverFile(json) {
      const { file, key, name } = await identity();
      if (!isPacked(file.name)) return { name, open: () => file };
      return { name, open: () => converted ??= json(key, file).catch(error => { converted = undefined; throw error; }) };
    },
    async name() { return (await identity()).name; },
    reference: relative(casePath, path),
  };
}
