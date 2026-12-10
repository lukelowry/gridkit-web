import { caseFolder, caseFolders, named, type Named } from './layout.js';
import { z } from 'zod';
import { geographyFolder } from './geography.js';

/** What went wrong, as a library says it: missing, read-only, authentication, unavailable, protocol, or a service's own. */
export class LibraryError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'LibraryError'; }
}

/** One item of a folder, as a library lists it: a folder's name without its slash. */
export interface Item { readonly name: string; readonly folder: boolean; readonly size: number }

/** How a file is read: given up with `signal`, its bytes counted as they arrive, and only bytes `[start, end)` where `range` names them. */
export interface Reading {
  /** Share this validator across reads that must come from the same revision of a file. */
  readonly revision?: { etag?: string };
  readonly signal?: AbortSignal | undefined;
  readonly progress?: ((received: number) => void) | undefined;
  readonly range?: readonly [start: number, end: number] | undefined;
}

/** Where cases are kept: a library service, or files on this computer. */
export interface Library {
  /** A folder's items. The root is ''; every other folder ends in a slash. */
  list(folder: string, signal?: AbortSignal): Promise<readonly Item[]>;
  /** A file beneath the root. */
  read(path: string, reading?: Reading): Promise<File>;
}

/** A folder's name as a library shows it: never hidden, never . or .., never a path. */
const visible = /^[^./\\\0][^/\\\0]*$/;
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** The folder holding `path`: '' at the root, else ending in a slash. */
const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

/** The filename within its library folder. */
export const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** A GridKit file in a library. */
export interface LibraryFile {
  /** Where it is beneath the library's root. */
  readonly path: string;
  readonly stem: string;
  readonly size: number;
}
type Resource = keyof typeof caseFolders;
/** A case and the requested resource lists, with its default state first. */
export type LibraryCase<R extends Resource = Resource> = LibraryFile & {
  readonly folder: string;
} & { readonly [K in R]: readonly LibraryFile[] };
export interface Folder<R extends Resource = Resource> { readonly path: string; readonly folders: readonly string[]; readonly cases: readonly LibraryCase<R>[] }

/** `item`, in `folder`, as a GridKit file; null where it is none. */
export function fileOf(folder: string, item: Item): (LibraryFile & Named) | null {
  const what = !item.folder && named(item.name);
  return what ? { ...what, path: folder + item.name, size: item.size } : null;
}

/** Assemble the cases from files already identified by their location or selected together. */
function casesOfFiles(path: string, files: readonly (LibraryFile & Named)[], singleOwner: boolean): LibraryCase[] {
  const cases = files.filter(file => file.kind === 'case').map(({ stem, path: file, size }) =>
    ({ path: file, stem, size, folder: shownIn(path, stem), states: [] as LibraryFile[], partitions: [] as LibraryFile[] }));
  const byStem = new Map(cases.map(entry => [entry.stem, entry]));
  for (const { kind, stem, path, size } of files) {
    if (kind !== 'state' && kind !== 'partition') continue;
    let owner = singleOwner && cases.length === 1 ? cases[0] : undefined;
    let candidate = stem;
    while (!owner) {
      owner = byStem.get(candidate);
      const dot = candidate.lastIndexOf('.');
      if (dot < 0) break;
      candidate = candidate.slice(0, dot);
    }
    if (owner) (kind === 'state' ? owner.states : owner.partitions).push({ stem, path, size });
  }
  for (const entry of cases) {
    const compare = (a: LibraryFile, b: LibraryFile) =>
      Number(b.stem === entry.stem) - Number(a.stem === entry.stem) || order.compare(a.stem, b.stem);
    entry.states.sort(compare);
    entry.partitions.sort(compare);
  }
  return cases.sort((a, b) => order.compare(a.stem, b.stem));
}

/** Files picked together have names and no directory information. */
export function pickedCases(items: readonly Item[]): LibraryCase[] {
  return casesOfFiles('', items.flatMap(item => fileOf('', item) ?? []), false);
}

/** List case resources without downloading them. Only their designated directories supply states and partitions. */
async function readFolder<R extends Resource>(library: Library, path: string, resources: readonly R[], signal?: AbortSignal): Promise<Folder<R>> {
  const items = await library.list(path, signal), folders: string[] = [];
  const files = items.flatMap(item => {
    const file = fileOf(path, item);
    return file?.kind === 'case' ? [file] : [];
  });
  for (const item of items) {
    if (!item.folder || !visible.test(item.name)) continue;
    const child = path + item.name + '/';
    if (caseFolder(item.name)) {
      if (!files.length || !resources.some(kind => kind === item.name)) continue;
      for (const itemFile of await library.list(child, signal)) {
        const file = fileOf(child, itemFile);
        if (file?.kind === caseFolders[item.name]) files.push(file);
      }
    } else if (child !== geographyFolder) folders.push(child);
  }
  const cases = casesOfFiles(path, files, true).map(({ states, partitions, ...entry }) => {
    const all = { states, partitions };
    const selected = Object.fromEntries(resources.map(key => [key, all[key]])) as Pick<LibraryCase, R>;
    return { ...entry, ...selected };
  });
  return { path, folders: folders.sort(order.compare), cases };
}

/** A folder named for its case, as in GridKit's cases folder, shows the case in its parent. */
function shownIn(path: string, stem: string) {
  const parent = path.replace(/[^/]+\/$/, '');
  return path.slice(parent.length, -1) === stem.split('.')[0] ? parent : path;
}

interface WalkOptions { readonly signal?: AbortSignal; readonly width?: number }
/** Walk case folders concurrently. The default includes both resource lists. */
export function walk(library: Library, options?: WalkOptions): AsyncGenerator<Folder>;
export function walk<R extends Resource>(library: Library, options: WalkOptions & { resources: readonly R[] }): AsyncGenerator<Folder<R>>;
export async function* walk(library: Library, { signal, width = 6, resources = ['states', 'partitions'] }: WalkOptions & { resources?: readonly Resource[] } = {}) {
  if (!Number.isInteger(width) || width < 1) throw new RangeError('Walk width must be a positive integer.');
  const waiting = [''], reading = new Map<string, Promise<Folder>>();
  while (waiting.length || reading.size) {
    while (waiting.length && reading.size < width) {
      const path = waiting.shift()!;
      reading.set(path, readFolder(library, path, resources, signal));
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

// Favorites name cases by their paths beneath the root, as folders list them.
const favoritePath = z.string().refine(path => {
  const parts = path.split('/'), file = named(parts.pop()!);
  return file?.kind === 'case' && parts.every(part => visible.test(part));
});
const libraryInfo = z.object({ favorites: z.array(favoritePath).default([]) });

/** The cases the library keeps as favorites in library.json. */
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
