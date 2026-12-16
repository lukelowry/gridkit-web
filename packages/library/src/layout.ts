/** GridKit's files, by what they hold. */
export type Kind = 'case' | 'state' | 'partition' | 'solver';
/**
 * What a name says a file is: `Base[.qualifier].kind.json`, as GridKit's cases and examples name files. Its stem is all before
 * the kind: `IEEE39`, `IEEE39.peak`.
 */
export interface Named { readonly stem: string; readonly kind: Kind }

const gridkitFile = /^([A-Za-z0-9][^/\\\0]*)\.(case|state|partition|solver)\.json$/;
/** What `name` says the file is, or null where it is no GridKit file. */
export function named(name: string): Named | null {
  const match = gridkitFile.exec(name);
  return match ? { stem: match[1]!, kind: match[2] as Kind } : null;
}

export const caseFolders = { states: 'state', partitions: 'partition' } as const;

export function caseFolder(name: string): name is keyof typeof caseFolders {
  return Object.hasOwn(caseFolders, name);
}

/** One visible folder name, never a path. */
export const visibleName = /^[^./\\\x00-\x1f][^/\\\x00-\x1f]*$/;

/** A case folder and its main file share a name, including in nested libraries. */
export const casePath = (folder: string) => folder + '/' + folder.split('/').at(-1) + '.case.json';

/** A path is relative to the library and cannot address hidden files or service routes. */
export const inventoryFile = 'index.json';
export const libraryPath = (path: string) =>
  path !== inventoryFile && path !== 'health' && path.split('/').every(part => visibleName.test(part));
