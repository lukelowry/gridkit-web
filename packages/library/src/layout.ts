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
export const visibleName = /^[^./\\\0][^/\\\0]*$/;

/** A case folder and its main file share a name, including in nested libraries. */
export const casePath = (folder: string) => folder + '/' + folder.split('/').at(-1) + '.case.json';

export const favoritesFile = 'favorites.yml';

/** Read the ordered folder list without loading YAML for libraries that omit it. */
export async function parseFavorites(text: string): Promise<string[]> {
  const { parseDocument, isSeq, isScalar } = await import('yaml');
  const { contents, errors, warnings } = parseDocument(text);
  if (errors.length || warnings.length) throw new Error('Invalid YAML in ' + favoritesFile);
  if (contents === null) return [];
  if (!isSeq(contents)) throw new Error('Expected a list of case folders in ' + favoritesFile);
  const paths = new Set<string>();
  for (const item of contents.items) {
    const folder = isScalar(item) && item.value;
    if (typeof folder !== 'string' || folder.endsWith('.json') || !folder.split('/').every(part => visibleName.test(part)))
      throw new Error('Invalid case folder in ' + favoritesFile);
    paths.add(casePath(folder));
  }
  return [...paths];
}
