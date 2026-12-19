import { z } from 'zod';
import { libraryFile, visibleName } from './paths.ts';
import { caseEntry, LibraryError, sortedCases, type Catalog } from './library.ts';

const folder = z.string().refine(path => !/\.(json|msgpack)$/.test(path) && path.split('/').every(part => visibleName.test(part)));
const caseList = z.array(folder).transform(folders => [...new Set(folders)]);
const collectionName = z.string().min(1).refine(name => name === name.trim() && !/^(all cases|favorites)$/i.test(name));
export const settings = z.strictObject({
  cases: z.strictObject({
    favorites: caseList.optional(),
    collections: z.record(collectionName, caseList).optional(),
  }).optional(),
});

const index = settings.extend({
  files: z.array(z.strictObject({ path: z.string(), size: z.int().nonnegative(), indexSize: z.int().positive() })),
});

/** Resolve the flat HTTP index once. Inputs may precede their case. */
export function catalog(value: unknown): Catalog {
  const parsed = index.safeParse(value);
  const invalid = () => new LibraryError('protocol', 'Invalid library index.');
  if (!parsed.success) throw invalid();
  const { files, cases } = parsed.data;
  const seen = new Set<string>();
  const entries = new Map<string, ReturnType<typeof caseEntry>>();
  const inputs = [];
  for (const file of files) {
    const info = libraryFile(file.path);
    if (!info || seen.has(file.path)) throw invalid();
    seen.add(file.path);
    const { id, stem, kind } = info;
    const item = { path: file.path, size: file.size + file.indexSize + 11, stem };
    if (kind === 'case') entries.set(id, caseEntry(item, id.slice(0, id.lastIndexOf('/') + 1)));
    else inputs.push({ id, kind, item });
  }
  for (const { id, kind, item } of inputs) {
    const entry = entries.get(id);
    if (!entry) throw invalid();
    (kind === 'state' ? entry.states : entry.partitions).push(item);
  }
  const resolve = (ids: string[]) => ids.flatMap(id => entries.get(id) ?? []);
  return {
    cases: sortedCases([...entries.values()]),
    favorites: resolve(cases?.favorites ?? []),
    collections: Object.entries(cases?.collections ?? {}).map(([label, ids]) => ({ label, cases: resolve(ids) }))
      .filter(group => group.cases.length),
  };
}
