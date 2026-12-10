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
