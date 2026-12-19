import { readdir } from 'node:fs/promises';
import { inject } from 'vitest';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { casesIn } from '../src/library.js';
import { libraryPath } from '../src/paths.js';

declare module 'vitest' {
  interface ProvidedContext { stagedLibrary?: string }
}

export const library = inject('stagedLibrary') ?? fileURLToPath(new URL('../../../library/', import.meta.url));
const entries = await readdir(library, { recursive: true, withFileTypes: true });
const paths = entries.filter(entry => entry.isFile())
  .map(entry => relative(library, join(entry.parentPath, entry.name)).split(sep).join('/'));
export const cases = casesIn(paths.filter(libraryPath).map(path => ({ path, size: 0 })));
