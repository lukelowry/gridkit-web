import { execFileSync } from 'node:child_process';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inventorySchema, inventoryFile, libraryPath } from 'library';
import { contentType } from 'library';
import { fileDigest, matchesFile } from './digest.ts';
import { fileUrl, libraryUrl, verifyLibrary } from './check.ts';
import deployment from './wrangler.json' with { type: 'json' };

const bucket = deployment.r2_buckets.find(binding => binding.binding === 'LIBRARY')!.bucket_name;
const base = libraryUrl();
if (!process.env.LIBRARY_ROOT) throw new Error('Set LIBRARY_ROOT to the directory prepared for publication.');
const root = await realpath(process.env.LIBRARY_ROOT);
// Wrangler's own script, run by this Node: its command shim is not a program Node can start everywhere.
const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
const config = fileURLToPath(new URL('wrangler.json', import.meta.url));
const r2 = (...args: string[]) => execFileSync(process.execPath, [wrangler, 'r2', 'object', ...args, '--config', config, '--remote'], { stdio: 'inherit' });

const [mode, ...keys] = process.argv.slice(2);
const plan = mode === '--plan', prune = mode === '--prune';
if ((mode && !plan && !prune) || (prune ? !keys.length : keys.length))
  throw new Error('Use --plan, or --prune followed by the exact public keys to remove.');

const index = join(root, inventoryFile);
if (await realpath(index) !== index) throw new Error('Expected a regular index file.');
const inventory = inventorySchema.parse(JSON.parse(await readFile(index, 'utf8')));
if (inventory.configError || !inventory.files.length) throw new Error('Expected a nonempty validated inventory.');

// Validate every staged file before touching the bucket. Publish the inventory last.
const digests = new Map<string, string>();
for (const { path, size } of inventory.files) {
  const file = join(root, path);
  if (await realpath(file) !== file || (await stat(file)).size !== size) throw new Error('Rebuild the inventory for ' + path);
  digests.set(path, await fileDigest(file));
}
digests.set(inventoryFile, await fileDigest(index));
if (prune && keys.some(key => !libraryPath(key) || digests.has(key))) throw new Error('Only unlisted library files may be pruned.');
for (const [path, digest] of digests) {
  const matches = () => matchesFile(fileUrl(base, path), digest, contentType(path));
  if (await matches()) continue;
  if (prune) throw new Error('Publish and verify the inventory before pruning.');
  console.log('Upload ' + path);
  if (plan) continue;
  r2('put', bucket + '/' + path, '--file', join(root, path), '--content-type', contentType(path));
  if (!await matches()) throw new Error('Uploaded file could not be verified: ' + path);
}
if (!plan) await verifyLibrary(base);
if (prune) for (const path of new Set(keys)) {
  r2('delete', bucket + '/' + path);
  const response = await fetch(fileUrl(base, path), { method: 'HEAD', cache: 'no-store' });
  if (response.status !== 404) throw new Error('File is still accessible: ' + path);
}
console.log((plan ? 'Planned ' : 'Verified ') + inventory.files.length + ' library files.');
