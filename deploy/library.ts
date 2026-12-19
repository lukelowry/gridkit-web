import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { catalog, directory, plan, reviewed } from './cloudflare/library/catalog.ts';
import { pull, remote, stage } from './cloudflare/library/publish.ts';
import { verifyRelease } from './cloudflare/library/verify.ts';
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

// Read the candidate with production's read-only R2 permission. Test only its verified files.
async function verify() {
  assert.ok(process.env.CLOUDFLARE_ACCOUNT_ID && process.env.CLOUDFLARE_API_TOKEN,
    'Set CLOUDFLARE_ACCOUNT_ID and supply an R2 read token in CLOUDFLARE_API_TOKEN.');
  const { bucket, checksums } = await reviewed();
  const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
  const stagedLibrary = await mkdtemp(join(tmpdir(), 'gridkit-library-'));
  try {
    for (const [path, expected] of Object.entries(checksums)) {
      const file = join(stagedLibrary, path);
      await mkdir(dirname(file), { recursive: true });
      execFileSync(process.execPath, [wrangler, 'r2', 'object', 'get', bucket + '/' + path,
        '--file', file, '--remote', '--config', config], { stdio: ['ignore', 'ignore', 'inherit'] });
      const digest = createHash('sha256');
      for await (const bytes of createReadStream(file)) digest.update(bytes);
      assert.equal(digest.digest('hex'), expected, 'Incorrect staged object: ' + path);
    }
    delete process.env.CLOUDFLARE_API_TOKEN;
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
  const { source, store } = await remote();
  const { copied, uploaded } = await stage(directory, target, source, store);
  console.log(target.bucket, copied, 'copied,', uploaded, 'uploaded');
} else if (command === 'verify' && !args.length) await verify();
else if (command === 'live' && !args.length) await verifyRelease();
else throw new Error('Use pull <case>, plan [case ...] [--remove case-or-input], stage, verify or live.');
