import { basename, relative, type FileSource } from 'library';

export const studyInputKinds = ['state', 'partition'] as const;
export type StudyInputKind = typeof studyInputKinds[number];

/** The first 64 bits of the bytes' SHA-256: a name, not a checksum. */
export async function fileTag(bytes: Blob | Uint8Array<ArrayBuffer>) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes instanceof Blob ? await bytes.arrayBuffer() : bytes));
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
  open(signal?: AbortSignal): Promise<File>;
  discard(): void;
}

export function studyInput<K extends StudyInputKind>(kind: K, source: FileSource, path: string, casePath = ''): StudyInput<K> {
  const suffix = '.' + kind + '.json', file = basename(path);
  const stem = file.endsWith(suffix) ? file.slice(0, -suffix.length) : file;
  const plain = stem.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 128 - suffix.length - 17) || kind;
  let cached: File | undefined, name: Promise<string> | undefined;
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
    discard() { cached = undefined; name = undefined; },
    async name() {
      const bytes = await open();
      return name ??= fileTag(bytes).then(tag => `${plain}.${tag}${suffix}`).catch(cause => {
        name = undefined;
        throw cause;
      });
    },
    reference: relative(casePath, path),
  };
}
