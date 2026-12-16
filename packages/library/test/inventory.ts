import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { walk, type LibraryCase } from '../src/library.js';

export const library = fileURLToPath(new URL('../../../library/', import.meta.url));

export async function list(path: string) {
  const entries = await readdir(join(library, path), { withFileTypes: true });
  return entries.map(entry => ({ name: entry.name, folder: entry.isDirectory(), size: 0 }));
}

export const cases: LibraryCase[] = [];
for await (const folder of walk({ list })) cases.push(...folder.cases);
