import { named } from 'formats';
import { z } from 'zod';
import { caseEntry, libraryFile, LibraryError, sortedCases, type Catalog, type Reading } from './library.ts';

/** One visible folder name, never a path. */
const visibleName = /^[^./\\\x00-\x1f][^/\\\x00-\x1f]*$/;
const folder = z.string().refine(path => !/\.(json|msgpack)$/.test(path) && path.split('/').every(part => visibleName.test(part)));
const caseList = z.array(folder).transform(folders => [...new Set(folders)]);
const collectionName = z.string().min(1).refine(name => name === name.trim() && !/^(all cases|favorites)$/i.test(name));
const index = z.strictObject({
  cases: z.strictObject({
    favorites: caseList.optional(),
    collections: z.record(collectionName, caseList).optional(),
  }).optional(),
  files: z.array(z.object({ path: z.string(), size: z.int().nonnegative() })),
});

/** The library stores a case as cases/<folder>/<case>/<case>.case.msgpack, and its inputs in states/ and partitions/ beside it. */
function placeOf(path: string) {
  const parts = path.split('/');
  if (parts.shift() !== 'cases' || parts.length < 2 || !parts.every(part => visibleName.test(part))) return;
  const name = parts.pop()!, file = named(name);
  if (!file || file.kind === 'solver' || !name.endsWith('.msgpack')) return;
  const beside = file.kind === 'case' ? '' : file.kind + 's';
  if (beside && parts.pop() !== beside) return;
  const owner = parts.at(-1);
  if (!owner || parts.includes('states') || parts.includes('partitions')) return;
  if (file.stem !== owner && (file.kind === 'case' || !file.stem.startsWith(owner + '.'))) return;
  return { id: parts.join('/'), kind: file.kind, reference: beside ? `${beside}/${name}` : name };
}

/** The cases of a library's index, whose inputs may precede their case. Each file is read from its path as it is opened. */
export function catalog(value: unknown, read: (path: string, reading?: Reading) => Promise<File>): Catalog {
  const parsed = index.safeParse(value), invalid = () => new LibraryError('protocol', 'Invalid library index.');
  if (!parsed.success) throw invalid();
  const { files, cases } = parsed.data;
  const seen = new Set<string>(), entries = new Map<string, ReturnType<typeof caseEntry>>(), inputs = [];
  for (const { path, size } of files) {
    const place = placeOf(path);
    if (!place || seen.has(path)) throw invalid();
    seen.add(path);
    const { id, kind, reference } = place, file = libraryFile(reference, size, reading => read(path, reading));
    if (kind === 'case') entries.set(id, caseEntry(file, id.slice(0, id.lastIndexOf('/') + 1)));
    else inputs.push({ id, kind, file });
  }
  for (const { id, kind, file } of inputs) {
    const entry = entries.get(id);
    if (!entry) throw invalid();
    entry.inputs[kind].push(file);
  }
  const listed = (ids: string[] = []) => ids.flatMap(id => entries.get(id) ?? []);
  return {
    cases: sortedCases([...entries.values()]),
    favorites: listed(cases?.favorites),
    collections: Object.entries(cases?.collections ?? {}).map(([label, ids]) => ({ label, cases: listed(ids) })).filter(group => group.cases.length),
  };
}
