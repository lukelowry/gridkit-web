/** Recognized inputs. */
export type Kind = 'case' | 'state' | 'partition' | 'solver';
/**
 * What a name says a file is: `Base[.qualifier].kind.json`, by convention. Its stem is all before
 * the kind: `IEEE39`, `IEEE39.peak`.
 */
export interface Named { readonly stem: string; readonly kind: Kind }

const filePattern = /^([A-Za-z0-9][^/\\\0]*)\.(case|state|partition|solver)\.json$/;
/** What `name` says the file is, or null where it is unrecognized. */
export function named(name: string): Named | null {
  const match = filePattern.exec(name);
  return match ? { stem: match[1]!, kind: match[2] as Kind } : null;
}

export const caseFolders = { states: 'state', partitions: 'partition' } as const;

export function caseFolder(name: string): name is keyof typeof caseFolders {
  return Object.hasOwn(caseFolders, name);
}

/** One visible folder name, never a path. */
export const visibleName = /^[^./\\\x00-\x1f][^/\\\x00-\x1f]*$/;

/** A case folder and its main file share a name, including in nested libraries. */
export const casePath = (folder: string) => 'cases/' + folder + '/' + folder.split('/').at(-1) + '.case.json';

/** A path is relative to the library and cannot address hidden files or service routes. */
export const inventoryFile = 'index.json';
/** Return the owning case file for a case or one of its inputs. */
export function owner(path: string): string | undefined {
  const parts = path.split('/');
  if (parts.shift() !== 'cases' || parts.length < 2 || !parts.every(part => visibleName.test(part))) return;
  const file = named(parts.pop()!);
  if (!file || file.kind === 'solver') return;
  if (file.kind !== 'case' && parts.pop() !== file.kind + 's') return;
  const base = parts.at(-1);
  if (!base || parts.some(caseFolder)) return;
  if (file.stem !== base && (file.kind === 'case' || !file.stem.startsWith(base + '.'))) return;
  return casePath(parts.join('/'));
}

export const libraryPath = (path: string) =>
  owner(path) !== undefined || (path.startsWith('geography/') && path.endsWith('.pmtiles') && visibleName.test(path.slice(10)));
