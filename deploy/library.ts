import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { catalog, directory, plan, reviewed } from './cloudflare/library/catalog.ts';
import { cloudflare, pull, readStaged, stage } from './cloudflare/library/publish.ts';
import { verifyLibrary } from './cloudflare/library/verify.ts';
import { libraryUrl } from './url.ts';
import deployment from './cloudflare/library/wrangler.json' with { type: 'json' };

const config = fileURLToPath(new URL('./cloudflare/library/wrangler.json', import.meta.url));

async function prepare(args: string[]) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    remove: { type: 'string', multiple: true },
  } });
  const { files, bucket } = await plan(directory, catalog, positionals, values.remove ?? []);
  let changed = 0;
  for (const [path, file] of Object.entries(files)) {
    if (file.sha256 === catalog[path]?.sha256) continue;
    console.log(catalog[path] ? 'Modified' : 'Added', path);
    changed++;
  }
  for (const path of Object.keys(catalog)) if (!files[path]) console.log('Removed', path);
  if (changed || Object.keys(catalog).length !== Object.keys(files).length)
    await writeFile(new URL('./cloudflare/library/catalog.json', import.meta.url),
      '{\n' + Object.entries(files).map(([path, file]) => '  ' + JSON.stringify(path) + ': ' + JSON.stringify(file)).join(',\n') + '\n}\n');
  const previous = deployment.r2_buckets[0]!.bucket_name;
  if (previous !== bucket) {
    const text = await readFile(config, 'utf8');
    await writeFile(config, text.replace(JSON.stringify(previous), JSON.stringify(bucket)));
  }
  console.log(bucket, changed, 'changed,', Object.keys(files).length - changed, 'unchanged');
}

function wrangler() {
  const cli = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  const read = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--json'], { encoding: 'utf8' }));
  const { accounts } = read('whoami');
  assert.equal(accounts?.length, 1, 'Sign in to the GridKit account with Wrangler.');
  return cloudflare(accounts[0].id, read('auth', 'token').token);
}

async function verify() {
  const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_R2_READ_TOKEN } = process.env;
  assert.ok(CLOUDFLARE_ACCOUNT_ID && CLOUDFLARE_R2_READ_TOKEN, 'Missing R2 read credentials.');
  delete process.env.CLOUDFLARE_R2_READ_TOKEN;
  const api = cloudflare(CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_R2_READ_TOKEN);
  const { bucket, checksums } = await reviewed();
  const stagedLibrary = await mkdtemp(join(tmpdir(), 'gridkit-library-'));
  try {
    for (const [path, expected] of Object.entries(checksums)) {
      const file = join(stagedLibrary, path);
      await mkdir(dirname(file), { recursive: true });
      const bytes = await readStaged(api, bucket, path, expected);
      assert.ok(bytes, 'Missing staged file ' + path);
      await writeFile(file, bytes);
    }
    const { startVitest } = await import('vitest/node');
    const tests = await startVitest('test', [], { mode: 'wasm', run: true, watch: false, provide: { stagedLibrary } });
    await tests.close();
    assert.ok(tests.state.getFiles().length && !tests.state.getCountOfFailedTests() && !process.exitCode, 'Library checks failed.');
    console.log('Verified', bucket);
  } finally {
    await rm(stagedLibrary, { recursive: true, force: true });
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === 'plan') await prepare(args);
else if (command === 'pull' && args.length === 1) await pull(directory, catalog, args[0]!);
else if (command === 'stage' && !args.length) {
  const target = await reviewed();
  const uploaded = await stage(directory, target, wrangler());
  console.log(target.bucket, uploaded, 'uploaded');
} else if (command === 'verify' && !args.length) await verify();
else if (command === 'live' && !args.length) {
  const count = await verifyLibrary(libraryUrl, (await reviewed()).checksums);
  console.log(`Verified ${count} library files and the index at ${libraryUrl}`);
} else throw new Error('Use pull <case>, plan [case ...] [--remove case-or-input], stage, verify or live.');
