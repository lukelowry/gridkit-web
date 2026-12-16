import { z } from 'zod';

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

export const libraryConfigFile = 'library.yml';

const folder = z.string().refine(path => !path.endsWith('.json') && path.split('/').every(part => visibleName.test(part)));
const caseList = z.array(folder).transform(folders => [...new Set(folders.map(casePath))]);
const collectionName = z.string().min(1).refine(name => name === name.trim() && !/^(all cases|favorites)$/i.test(name));
const config = z.strictObject({
  favorites: caseList.optional(),
  collections: z.record(collectionName, caseList).optional(),
});
export type LibraryConfig = z.infer<typeof config>;

/** Both favorites and collections name case folders in display order. */
export async function parseLibraryConfig(text: string): Promise<LibraryConfig> {
  const { parseDocument } = await import('yaml');
  const doc = parseDocument(text);
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid YAML in ' + libraryConfigFile);
  return config.parse(doc.contents === null ? {} : doc.toJS({ maxAliasCount: 0 }));
}
