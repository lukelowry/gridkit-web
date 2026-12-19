import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { casePath, inventoryFile, inventoryOf, libraryConfigFile, owner, parseLibraryConfig, type Inventory, type LibraryConfig } from 'library';
import { scan } from 'library/node';
import approved from './catalog.json' with { type: 'json' };
import deployment from './wrangler.json' with { type: 'json' };

export type Catalog = Record<string, { size: number; sha256: string }>;
export const directory = fileURLToPath(new URL('../../../library', import.meta.url));
export const catalog: Catalog = approved;

export function publicPaths({ files, cases, configError }: Inventory) {
  assert.ok(!configError, configError);
  assert.ok(files.some(file => file.path.endsWith('.case.json')), 'The public library must contain a case.');
  const paths = new Set(files.map(file => file.path));
  for (const folder of [...cases?.favorites ?? [], ...Object.values(cases?.collections ?? {}).flat()])
    assert.ok(paths.has(casePath(folder)), 'Missing configured case ' + folder);
  return paths;
}

export function candidateName(files: Record<string, string>) {
  return 'gridkit-library-' + hash('sha256', JSON.stringify(files)).slice(0, 16);
}

export function snapshot(files: Catalog, config: LibraryConfig) {
  const entries = Object.entries(files).map(([path, { size, sha256 }]) => {
    assert.ok(owner(path), 'Unexpected library path ' + path);
    assert.match(sha256, /^[0-9a-f]{64}$/);
    return { path, size };
  });
  const inventory = inventoryOf(entries, config);
  const paths = publicPaths(inventory);
  assert.equal(paths.size, entries.length, 'Each state and partition needs its case.');
  const index = JSON.stringify(inventory);
  const checksums = Object.fromEntries([...paths].map(path => [path, files[path]!.sha256]));
  checksums[inventoryFile] = hash('sha256', index);
  return { inventory, checksums, index, bucket: candidateName(checksums) };
}

export async function reviewed() {
  const config = await parseLibraryConfig(await readFile(join(directory, libraryConfigFile), 'utf8'));
  const result = snapshot(catalog, config);
  assert.deepEqual(deployment.r2_buckets, [{ binding: 'LIBRARY', bucket_name: result.bucket }],
    'Run node deploy/library.ts plan to update the library binding.');
  return result;
}

export function caseFiles(files: Catalog, folder: string) {
  const main = casePath(folder);
  const paths = Object.keys(files).filter(path => owner(path) === main);
  assert.ok(paths.includes(main), 'Unknown case ' + folder);
  return paths;
}

export async function localFile(root: string, path: string) {
  const file = join(root, path);
  assert.equal(await realpath(file), file, 'Expected a regular file at ' + path);
  return readFile(file);
}

// Merge named inputs only. Missing local files never imply removal.
export async function plan(root: string, base: Catalog, folders: string[], remove: string[]) {
  const { files, cases } = await scan(root);
  const next = { ...base };
  for (const folder of new Set(folders)) {
    const main = casePath(folder);
    assert.ok(files.some(file => file.path === main), 'Missing local case ' + folder);
    for (const { path } of files.filter(file => owner(file.path) === main)) {
      const bytes = await localFile(root, path);
      next[path] = { size: bytes.length, sha256: hash('sha256', bytes) };
    }
  }
  for (const name of remove) {
    if (owner(name) && owner(name) !== name) {
      assert.ok(next[name], 'Unknown input ' + name);
      delete next[name];
    } else {
      for (const path of caseFiles(next, name)) delete next[path];
    }
  }
  const result = snapshot(next, cases ? { cases } : {});
  const sorted = Object.fromEntries(result.inventory.files.map(({ path }) => [path, next[path]!]));
  return { ...result, files: sorted };
}
