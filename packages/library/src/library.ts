import { z } from 'zod';

/** What went wrong, as a library says it: missing, read-only, authentication, unavailable, protocol, or a service's own. */
export class LibraryError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'LibraryError'; }
}

/** One item of a folder, as a library lists it: a folder's name without its slash. */
export interface Item { readonly name: string; readonly folder: boolean; readonly size: number; readonly modified: Date | null }

/** How a file is read: given up with `signal`, its bytes counted as they arrive. */
export interface Reading { readonly signal?: AbortSignal | undefined; readonly progress?: ((received: number) => void) | undefined }

/** Where cases are kept: a library service, or files on this computer. */
export interface Library {
  /** A folder's items. The root is ''; every other folder ends in a slash. */
  list(folder: string, signal?: AbortSignal): Promise<readonly Item[]>;
  /** A file beneath the root. */
  read(path: string, reading?: Reading): Promise<File>;
}

/** GridKit's files, by what they hold. */
export type Kind = 'case' | 'state' | 'solver';
/**
 * What a name says a file is: `Base[.qualifier].kind.json`, as GridKit's cases and examples name files. Its stem is all before
 * the kind: `IEEE39`, `IEEE39.peak`.
 */
export interface Named { readonly stem: string; readonly kind: Kind }

const gridkitFile = /^([A-Za-z0-9][^/\\\0]*)\.(case|state|solver)\.json$/;
/** A folder's name as a library shows it: never hidden, never . or .., never a path. */
const visible = /^[^./\\\0][^/\\\0]*$/;
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** What `name` says the file is, or null where it is no GridKit file. */
export function named(name: string): Named | null {
  const match = gridkitFile.exec(name);
  return match ? { stem: match[1]!, kind: match[2] as Kind } : null;
}

/** The folder holding `path`: '' at the root, else ending in a slash. */
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

/** A GridKit file in a library. */
export interface LibraryFile {
  /** Where it is beneath the library's root. */
  readonly path: string;
  readonly stem: string;
  readonly size: number;
  readonly modified: Date | null;
}
/** A case in a library, and the files written for it beside it. */
export interface LibraryCase extends LibraryFile {
  /** The folder it is shown in: its own, or that folder's parent where the folder is named for it. */
  readonly folder: string;
  /** Its states: its own first, then those qualified from it, in natural order. */
  readonly states: readonly LibraryFile[];
  /** Its solver files, in the same order. */
  readonly solvers: readonly LibraryFile[];
}
/** A folder, read: the folders in it, and its cases. Every other file is left out. */
export interface Folder { readonly path: string; readonly folders: readonly string[]; readonly cases: readonly LibraryCase[] }

/** `item`, in `folder`, as a GridKit file; null where it is none. */
export function fileOf(folder: string, item: Item): (LibraryFile & Named) | null {
  const what = !item.folder && named(item.name);
  return what ? { ...what, path: folder + item.name, size: item.size, modified: item.modified } : null;
}

/**
 * The folder at `path`, read from its `items`: each case with the states and solver files written for it. A file belongs to the
 * case in its folder with the longest stem it extends.
 */
export function folderOf(path: string, items: Iterable<Item>): Folder {
  const folders: string[] = [], files: (LibraryFile & Named)[] = [];
  for (const item of items) {
    if (item.folder) { if (visible.test(item.name)) folders.push(`${path}${item.name}/`); continue; }
    const file = fileOf(path, item);
    if (file) files.push(file);
  }
  const plain = ({ path, stem, size, modified }: LibraryFile): LibraryFile => ({ path, stem, size, modified });
  const cases = files.filter(file => file.kind === 'case')
    .map(file => ({ ...plain(file), folder: shownIn(path, file.stem), states: [] as LibraryFile[], solvers: [] as LibraryFile[] }));
  const byStem = new Map(cases.map(entry => [entry.stem, entry]));
  for (const file of files) {
    if (file.kind === 'case') continue;
    let stem = file.stem;
    while (stem) {
      const owner = byStem.get(stem);
      if (owner) {
        (file.kind === 'state' ? owner.states : owner.solvers).push(plain(file));
        break;
      }
      const dot = stem.lastIndexOf('.');
      if (dot < 0) break;
      stem = stem.slice(0, dot);
    }
  }
  for (const entry of cases) for (const list of [entry.states, entry.solvers])
    list.sort((a, b) => Number(b.stem === entry.stem) - Number(a.stem === entry.stem) || order.compare(a.stem, b.stem));
  return { path, folders: folders.sort(order.compare), cases: cases.sort((a, b) => order.compare(a.stem, b.stem)) };
}

/** A folder named for its case, as in GridKit's cases folder, shows the case in its parent. */
function shownIn(path: string, stem: string) {
  const parent = path.replace(/[^/]+\/$/, '');
  return path.slice(parent.length, -1) === stem.split('.')[0] ? parent : path;
}

/** Every folder of `library`, each as soon as it is read, `width` at a time. A folder that cannot be read ends the walk. */
export async function* walk(library: Library, signal?: AbortSignal, width = 6): AsyncGenerator<Folder> {
  const waiting = [''], reading = new Map<string, Promise<Folder>>();
  while (waiting.length || reading.size) {
    while (waiting.length && reading.size < width) {
      const path = waiting.shift()!;
      reading.set(path, library.list(path, signal).then(items => folderOf(path, items)));
    }
    const folder = await Promise.race(reading.values());
    reading.delete(folder.path);
    waiting.push(...folder.folders);
    yield folder;
  }
}

/** Where `name`, as the file at `at` names it, is in the library: beside that file, and never above the root. */
export function resolve(at: string, name: string): string {
  const parts = name.startsWith('/') ? [] : parentOf(at).split('/').filter(Boolean);
  for (const part of name.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

/** How the file at `at` names the file at `path`, both beneath the root: what `resolve` reads back as `path`. */
export function relative(at: string, path: string): string {
  const from = parentOf(at).split('/').filter(Boolean), to = path.split('/');
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => '..'), ...to.slice(common)].join('/');
}

// Favorites name cases and solver files by their paths beneath the root, as folders list them.
const favoritePath = z.string().refine(path => {
  const parts = path.split('/'), file = named(parts.pop()!);
  return !!file && file.kind !== 'state' && parts.every(part => visible.test(part));
});
const libraryInfo = z.object({ favorites: z.array(favoritePath).default([]) });

/** The cases and solver files `library` keeps as favorites, in its library.json; none where it has none. */
export async function favoritesOf(library: Library, signal?: AbortSignal): Promise<readonly string[]> {
  let text: string;
  try { text = await (await library.read('library.json', { signal })).text(); }
  catch (cause) {
    if (cause instanceof LibraryError && cause.code === 'missing') return [];
    throw cause;
  }
  try { return [...new Set(libraryInfo.parse(JSON.parse(text)).favorites)]; }
  catch { throw new LibraryError('protocol', 'Favorites could not be read from library.json.'); }
}
