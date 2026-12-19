import { z } from 'zod';
import { visibleName } from './paths.ts';

const folder = z.string().refine(path => !path.endsWith('.json') && path.split('/').every(part => visibleName.test(part)));
const caseList = z.array(folder).transform(folders => [...new Set(folders)]);
const collectionName = z.string().min(1).refine(name => name === name.trim() && !/^(all cases|favorites)$/i.test(name));
const cases = z.strictObject({
  favorites: caseList.optional(),
  collections: z.record(collectionName, caseList).optional(),
});

export const libraryConfigSchema = z.strictObject({ cases: cases.optional() });
export type LibraryConfig = z.infer<typeof libraryConfigSchema>;
