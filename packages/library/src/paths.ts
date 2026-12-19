import { isPacked, named } from 'solver/filenames';

/** The folder holding `path`: '' at the root, else ending in a slash. */
const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/') + 1);

/** The filename within its library folder. */
export const basename = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** One visible folder name, never a path. */
export const visibleName = /^[^./\\\x00-\x1f][^/\\\x00-\x1f]*$/;

/** A published file belongs to one case, identified by its directory below cases/. */
export function libraryFile(path: string) {
  const parts = path.split('/');
  if (parts.shift() !== 'cases' || parts.length < 2 || !parts.every(part => visibleName.test(part))) return;
  const name = parts.pop()!;
  if (!isPacked(name)) return;
  const file = named(name);
  if (!file || file.kind === 'solver') return;
  if (file.kind !== 'case' && parts.pop() !== file.kind + 's') return;
  const base = parts.at(-1);
  if (!base || parts.includes('states') || parts.includes('partitions')) return;
  if (file.stem !== base && (file.kind === 'case' || !file.stem.startsWith(base + '.'))) return;
  return { id: parts.join('/'), kind: file.kind, stem: file.stem };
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
