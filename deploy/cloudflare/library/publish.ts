import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { contentType, inventoryFile, libraryFileUrl, libraryPath, type Inventory } from 'library';
import { mapFiles, scan } from 'library/node';
import { deploymentUrl } from '../../url.ts';
import { metadata, publicPaths, readIndex, verifyLibrary } from './verify.ts';
import deployment from './wrangler.json' with { type: 'json' };

const bucket = deployment.r2_buckets.find(binding => binding.binding === 'LIBRARY')!.bucket_name;
const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
const config = fileURLToPath(new URL('wrangler.json', import.meta.url));

function r2(args: string[], input?: string) {
  execFileSync(process.execPath, [wrangler, 'r2', 'object', ...args, '--config', config, '--remote'],
    { input, stdio: ['pipe', 'inherit', 'inherit'] });
}

async function digest(bytes: AsyncIterable<Uint8Array>) {
  const hash = createHash('md5');
  for await (const chunk of bytes) hash.update(chunk);
  return hash.digest('hex');
}

/** Only multipart objects need a full download. R2 gives single-part files their MD5 as ETag. */
export async function matches(base: URL, path: string, expected: string) {
  const etag = (await metadata(base, path))?.get('ETag');
  if (!etag) return false;
  if (/^"[a-f0-9]{32}"$/i.test(etag)) return etag.toLowerCase() === `"${expected}"`;
  const response = await fetch(libraryFileUrl(base, path), { cache: 'no-store', headers: { 'If-Match': etag } });
  if (!response.ok || !response.body) throw new Error('Could not verify ' + path);
  return await digest(response.body) === expected;
}

export function checkRemovals(current: Inventory | null, paths: ReadonlySet<string>, prune: ReadonlySet<string>) {
  for (const key of prune) if (!libraryPath(key) || paths.has(key)) throw new Error('Cannot prune ' + key);
  const missing = current?.files.filter(({ path }) => !paths.has(path) && !prune.has(path));
  if (missing?.length) throw new Error('Missing from staging. Restore these files or explicitly --prune them:\n' +
    missing.map(file => file.path).join('\n'));
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { plan: { type: 'boolean' }, prune: { type: 'string', multiple: true } } });
  const prune = new Set(values.prune);
  const base = deploymentUrl('LIBRARY_URL');
  if (!process.env.LIBRARY_ROOT) throw new Error('Set LIBRARY_ROOT to the directory prepared for publication.');
  const root = await realpath(process.env.LIBRARY_ROOT);
  const inventory = await scan(root), paths = publicPaths(inventory);
  const current = await readIndex(base);
  checkRemovals(current, paths, prune);

  // Finish every comparison before writing. Keep the index unchanged until all uploads pass.
  const changes = await mapFiles(inventory.files, async ({ path }) => {
    const file = join(root, path);
    if (await realpath(file) !== file) throw new Error('Expected a regular file at ' + path);
    const local = await digest(createReadStream(file));
    return await matches(base, path, local) ? null : { path, local };
  });
  for (const change of changes) {
    if (!change) continue;
    const { path, local } = change;
    console.log('Upload ' + path);
    if (values.plan) continue;
    r2(['put', bucket + '/' + path, '--file', join(root, path), '--content-type', contentType(path)]);
    if (!await matches(base, path, local)) throw new Error('Uploaded file could not be verified: ' + path);
  }
  if (!isDeepStrictEqual(inventory, current)) {
    console.log('Upload ' + inventoryFile);
    if (!values.plan) r2(['put', bucket + '/' + inventoryFile, '--pipe', '--content-type', contentType(inventoryFile)], JSON.stringify(inventory));
  }
  if (!values.plan) await verifyLibrary(base, inventory);
  for (const key of prune) {
    console.log('Remove ' + key);
    if (values.plan) continue;
    r2(['delete', bucket + '/' + key]);
    const response = await fetch(libraryFileUrl(base, key), { method: 'HEAD', cache: 'no-store' });
    if (response.status !== 404) throw new Error('File is still accessible: ' + key);
  }
  console.log(`${values.plan ? 'Compared' : 'Verified'} ${inventory.files.length} library files.`);
}
