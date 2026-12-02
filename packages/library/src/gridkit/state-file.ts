import type { Library, LibraryFile } from '../library.js';
import { parseState, type State } from '../state.js';

/** A state file runs start from: a file a solver is given, and its values. Each is read once, and only when something asks. */
export interface StateFile extends LibraryFile {
  /**
   * Its name for a solver: readable, and new whenever its path, size or time changes, so a solver still holding it from an
   * earlier page is not sent it again.
   */
  readonly name: string;
  open(): Promise<File>;
  values(): Promise<State>;
}

/** `file`, a state in `library`, as runs start from it. */
export function stateFile(library: Library, file: LibraryFile): StateFile {
  let bytes: Promise<File> | undefined, values: Promise<State> | undefined;
  const open = () => bytes ??= library.read(file.path).catch((cause: unknown) => { bytes = undefined; throw cause; });
  const { path, stem, size, modified } = file;
  return {
    path, stem, size, modified, open,
    // A solver keeps only plain names: letters and digits first, then those, dots, dashes and underscores.
    name: `${stem.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 96)}.${tag(`${path}\0${size}\0${modified?.getTime() ?? ''}`)}.state.json`,
    values: () => values ??= open().then(async read => parseState(await read.text()))
      .catch((cause: unknown) => { values = undefined; throw cause; }),
  };
}

/** FNV-1a: a name, not a checksum. */
function tag(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  return (hash >>> 0).toString(36);
}
