import { caseFolder, caseFolders, named, type Named } from './layout.js';
import { libraryConfigFile, parseLibraryConfig, type LibraryConfig } from './config.js';
import type { LibraryEntry } from './catalog.js';
import { geographyFolder } from './geography.js';

/** What went wrong, as a library says it: missing, read-only, authentication, unavailable, protocol, or a service's own. */
export class LibraryError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = 'LibraryError'; }
}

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
  /** Relative paths and byte sizes. Contents are fetched separately. */
  inventory(signal?: AbortSignal): Promise<readonly LibraryEntry[]>;
  /** A file beneath the root. */
  read(path: string, reading?: Reading): Promise<File>;
}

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
export function fileOf(item: LibraryEntry): (LibraryFile & Named) | null {
  const what = named(basename(item.path));
  return what ? { ...what, ...item } : null;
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
export function pickedCases(items: readonly LibraryEntry[]): LibraryCase[] {
  return casesOfFiles('', items.flatMap(item => fileOf(item) ?? []), false);
}

/** Group the inventory once. Only a case folder's own states/ and partitions/ supply its inputs. */
export function casesIn(items: readonly LibraryEntry[]): LibraryCase[] {
  const folders = new Map<string, (LibraryFile & Named)[]>();
  for (const item of items) {
    const file = fileOf(item);
    if (!file || file.kind === 'solver' || item.path.startsWith(geographyFolder)) continue;
    const parts = item.path.split('/');
    parts.pop();
    if (file.kind !== 'case') {
      const inputs = parts.pop();
      if (!inputs || !caseFolder(inputs) || caseFolders[inputs] !== file.kind) continue;
    }
    if (parts.some(caseFolder)) continue;
    const path = parts.length ? parts.join('/') + '/' : '';
    const files = folders.get(path);
    if (files) files.push(file);
    else folders.set(path, [file]);
  }
  return [...folders].flatMap(([path, files]) => casesOfFiles(path, files, true));
}

/** A folder named for its case, as in GridKit's cases folder, shows the case in its parent. */
function shownIn(path: string, stem: string) {
  const parent = path.replace(/[^/]+\/$/, '');
  return path.slice(parent.length, -1) === stem.split('.')[0] ? parent : path;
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

/** The optional library configuration, independent of case discovery. */
export async function libraryConfigOf(library: Library, signal?: AbortSignal): Promise<LibraryConfig> {
  let text: string;
  try { text = await (await library.read(libraryConfigFile, { signal })).text(); }
  catch (cause) {
    if (cause instanceof LibraryError && cause.code === 'missing') return {};
    throw cause;
  }
  try { return await parseLibraryConfig(text); }
  catch { throw new LibraryError('protocol', 'Could not read ' + libraryConfigFile + '.'); }
}
