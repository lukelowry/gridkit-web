import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contentType, inventoryFile } from 'library';
import { scan } from 'library/node';
import { publicPaths, verifyRelease } from './verify.ts';
import checksums from './checksums.json' with { type: 'json' };
import deployment from './wrangler.json' with { type: 'json' };

const bucket = deployment.r2_buckets.find(binding => binding.binding === 'LIBRARY')!.bucket_name;
const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
const config = fileURLToPath(new URL('wrangler.json', import.meta.url));
const root = fileURLToPath(new URL('../../../', import.meta.url));

function run(...args: string[]) {
  execFileSync(process.execPath, [wrangler, ...args, '--config', config], { stdio: 'inherit', cwd: root });
}

export function candidateName(files: Record<string, string>) {
  return 'gridkit-library-' + hash('sha256', JSON.stringify(files)).slice(0, 16);
}

export async function candidate(directory: string) {
  const library = await realpath(directory);
  const inventory = await scan(library);
  const paths = publicPaths(inventory);
  const index = JSON.stringify(inventory);
  const files: Record<string, string> = {};
  for (const path of paths) {
    const file = join(library, path);
    assert.equal(await realpath(file), file, 'Expected a regular library file at ' + path);
    files[path] = hash('sha256', await readFile(file));
  }
  files[inventoryFile] = hash('sha256', index);
  return { library, files, index };
}

// A new bucket isolates partial uploads from readers. Never modify the serving bucket.
async function stage({ library, files, index }: Awaited<ReturnType<typeof candidate>>) {
  execFileSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', '--mode', 'wasm'], { cwd: root, stdio: 'inherit' });
  run('r2', 'bucket', 'create', bucket, '--update-config=false');
  for (const [path, expected] of Object.entries(files)) {
    const bytes = path === inventoryFile ? Buffer.from(index) : await readFile(join(library, path));
    assert.equal(hash('sha256', bytes), expected, 'Changed during staging: ' + path);
    execFileSync(process.execPath, [wrangler, 'r2', 'object', 'put', bucket + '/' + path,
      '--pipe', '--content-type', contentType(path), '--remote', '--config', config],
    { cwd: root, input: bytes, stdio: ['pipe', 'inherit', 'inherit'] });
  }
}

function verifyBucket() {
  for (const [path, expected] of Object.entries(checksums)) {
    const bytes = execFileSync(process.execPath, [wrangler, 'r2', 'object', 'get', bucket + '/' + path,
      '--pipe', '--remote', '--config', config], { cwd: root, maxBuffer: 128 << 20 });
    assert.equal(hash('sha256', bytes), expected, 'Incorrect staged object: ' + path);
  }
}

if (import.meta.main) {
  const [mode, ...extra] = process.argv.slice(2);
  assert.ok(!extra.length && (mode === '--plan' || mode === '--stage' || mode === '--activate'),
    'Choose --plan, --stage or --activate.');
  if (mode === '--activate') {
    assert.equal(bucket, candidateName(checksums));
    verifyBucket();
    run('deploy');
    await verifyRelease();
  } else {
    const plan = await candidate(join(root, 'library'));
    console.log(JSON.stringify(plan.files, null, 2));
    console.log(candidateName(plan.files), Object.keys(plan.files).length, 'objects');
    assert.deepEqual(plan.files, checksums, 'Review all changed files and the index before staging.');
    assert.equal(bucket, candidateName(plan.files), 'The Worker must bind the reviewed candidate.');
    if (mode === '--stage') {
      await stage(plan);
      verifyBucket();
    }
  }
}
