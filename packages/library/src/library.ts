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
/** Resources are metadata. Their bytes are read only on selection. */
export interface LibraryCase extends LibraryFile {
  readonly folder: string;
  readonly states: readonly LibraryFile[];
  readonly partitions: readonly LibraryFile[];
}
export interface Folder { readonly path: string; readonly folders: readonly string[]; readonly cases: readonly LibraryCase[] }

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
    let owner = (singleOwner || kind === 'partition') && cases.length === 1 ? cases[0] : undefined;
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
async function readFolder(path: string, list: (path: string) => Promise<readonly Item[]>): Promise<Folder> {
  const items = await list(path), folders: string[] = [];
  const files = items.flatMap(item => {
    const file = fileOf(path, item);
    return file?.kind === 'case' ? [file] : [];
  });
  const resources = items.filter(item => item.folder && visible.test(item.name));
  await Promise.all(resources.map(async ({ name }) => {
    const child = path + name + '/';
    if (!caseFolder(name)) {
      if (child !== geographyFolder) folders.push(child);
      return;
    }
    if (!files.length) return;
    for (const item of await list(child)) {
      const file = fileOf(child, item);
      if (file?.kind === caseFolders[name]) files.push(file);
    }
  }));
  return { path, folders: folders.sort(order.compare), cases: casesOfFiles(path, files, true) };
}

/** A folder named for its case, as in GridKit's cases folder, shows the case in its parent. */
function shownIn(path: string, stem: string) {
  const parent = path.replace(/[^/]+\/$/, '');
  return path.slice(parent.length, -1) === stem.split('.')[0] ? parent : path;
}

interface WalkOptions { readonly signal?: AbortSignal; readonly width?: number }
/** Walk case folders concurrently, listing their states and partitions. */
export async function* walk(library: Pick<Library, 'list'>, { signal, width = 6 }: WalkOptions = {}): AsyncGenerator<Folder> {
  if (!Number.isInteger(width) || width < 1) throw new RangeError('Walk width must be a positive integer.');
  // All listings share the same limit, including sibling states/ and partitions/ reads.
  const queued: (() => void)[] = [];
  let slots = width;
  async function list(path: string) {
    if (slots) slots--;
    else await new Promise<void>(resume => queued.push(resume));
    try { return await library.list(path, signal); }
    finally {
      const resume = queued.shift();
      if (resume) resume();
      else slots++;
    }
  }
  const waiting = [''], reading = new Map<string, Promise<Folder>>();
  while (waiting.length || reading.size) {
    while (waiting.length && reading.size < width) {
      const path = waiting.shift()!;
      reading.set(path, readFolder(path, list));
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
