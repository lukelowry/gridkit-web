/**
 * Makes the library on Cloudflare hold exactly library/: every file there, and nothing else. It reads what the bucket holds as
 * the UI does, through the Worker, so it removes whatever anyone could be shown: `pnpm deploy:library`.
 */
import type { ListingEntry } from '@gridkit/library/http';
import { execFileSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const bucket = 'gridkit-library', base = 'https://gridkit-library.lukel.workers.dev/';
const root = fileURLToPath(new URL('../../library/', import.meta.url));
// Wrangler's own script, run by this Node: its command shim is not a program Node can start everywhere.
const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
const r2 = (...args: string[]) => execFileSync(process.execPath, [wrangler, 'r2', 'object', ...args, '--remote'], { stdio: 'inherit' });

/** Every file the Worker serves beneath `folder`, by path. */
async function served(folder = ''): Promise<string[]> {
  const answer = await fetch(base + folder.split('/').map(encodeURIComponent).join('/'));
  if (!answer.ok) throw new Error(`The library answered ${answer.status} for ${folder || 'its root'}.`);
  const items = await answer.json() as ListingEntry[];
  return (await Promise.all(items.map(item => item.is_dir ? served(folder + item.name) : [folder + item.name]))).flat();
}

const local = (await readdir(root, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name.endsWith('.json') && !entry.name.startsWith('.'))
  .map(entry => relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'));
for (const path of await served()) if (!local.includes(path)) r2('delete', `${bucket}/${path}`);
for (const path of local) r2('put', `${bucket}/${path}`, '--file', join(root, path), '--content-type', 'application/json');
if ((await served()).sort().join('\n') !== local.sort().join('\n')) throw new Error('The library on Cloudflare still differs from library/.');
console.log(`The library on Cloudflare is library/: ${local.length} files.`);
