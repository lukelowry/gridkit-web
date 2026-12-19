import { z } from 'zod';
import { visibleName } from './paths.ts';

export const libraryConfigFile = 'library.yml';

const folder = z.string().refine(path => !path.endsWith('.json') && path.split('/').every(part => visibleName.test(part)));
const caseList = z.array(folder).transform(folders => [...new Set(folders)]);
const collectionName = z.string().min(1).refine(name => name === name.trim() && !/^(all cases|favorites)$/i.test(name));
const cases = z.strictObject({
  favorites: caseList.optional(),
  collections: z.record(collectionName, caseList).optional(),
});

export const config = z.strictObject({ cases: cases.optional() });
export type LibraryConfig = z.infer<typeof config>;

/** Both favorites and collections name case folders in display order. */
export async function parseLibraryConfig(text: string): Promise<LibraryConfig> {
  const { parseDocument } = await import('yaml');
  const doc = parseDocument(text);
  if (doc.errors.length || doc.warnings.length) throw new Error('Invalid YAML in ' + libraryConfigFile);
  return config.parse(doc.contents === null ? {} : doc.toJS({ maxAliasCount: 0 }));
}
