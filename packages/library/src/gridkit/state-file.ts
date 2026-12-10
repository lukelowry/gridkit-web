import { relative, type Library } from '../library.js';
import { parseState, type State } from '../state.js';

/** A state file runs start from: a file a solver is given, and its values. Each is read once, and only when something asks. */
export interface StateFile {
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
  values(): Promise<State>;
}

/** `file`, a state in `library`, as runs of the case at `casePath` start from it. */
export function stateFile(library: Library, path: string, casePath = ''): StateFile {
  const stem = path.slice(path.lastIndexOf('/') + 1).replace(/\.state\.json$/, '');
  const plain = stem.replace(/[^A-Za-z0-9._-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 96) || 'state';
  const open = once(() => library.read(path));
  return {
    path, stem, open,
    // A solver keeps only plain names: letters and digits first, then those, dots, dashes and underscores.
    name: once(async () => `${plain}.${await fileTag(await open())}.state.json`),
    reference: relative(casePath, path),
    values: once(async () => parseState(await (await open()).text())),
  };
}

/** What `make` gives, kept once it is given: a failure is tried again when next asked. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let kept: Promise<T> | undefined;
  return () => kept ??= make().catch((cause: unknown) => { kept = undefined; throw cause; });
}

/** The first 64 bits of the bytes' SHA-256: a name, not a checksum. */
export async function fileTag(bytes: Blob) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await bytes.arrayBuffer()));
  return Array.from(hash.subarray(0, 8), byte => byte.toString(16).padStart(2, '0')).join('');
}
