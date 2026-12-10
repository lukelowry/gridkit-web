import { listingSchema } from '@gridkit/library/http/listing';
import { geographyFilename, geographyFolder, naturalEarth } from '@gridkit/library/geography';
import { execFileSync } from 'node:child_process';
import { fileDigest, matchesFile } from './digest.ts';
import { caseFolders, named } from '@gridkit/library/layout';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const bucket = 'gridkit-library', base = 'https://gridkit-library.lukel.workers.dev/';
const root = fileURLToPath(new URL('../../library/', import.meta.url));
// Wrangler's own script, run by this Node: its command shim is not a program Node can start everywhere.
const wrangler = join(dirname(createRequire(import.meta.url).resolve('wrangler/package.json')), 'bin', 'wrangler.js');
const config = fileURLToPath(new URL('wrangler.jsonc', import.meta.url));
const r2 = (...args: string[]) => execFileSync(process.execPath, [wrangler, 'r2', 'object', ...args, '--config', config, '--remote'], { stdio: 'inherit' });

/** Every file the Worker serves beneath `folder`, by path. */
async function served(folder = ''): Promise<string[]> {
  const answer = await fetch(base + folder.split('/').map(encodeURIComponent).join('/'));
  if (!answer.ok) throw new Error(`The library answered ${answer.status} for ${folder || 'its root'}.`);
  const items = listingSchema.parse(await answer.json());
  return (await Promise.all(items.map(item => item.is_dir ? served(folder + item.name) : [folder + item.name]))).flat();
}

// The public inventory includes large local files that are deliberately outside Git.
const cases = ['ACTIVSg200', 'ACTIVSg500', 'ACTIVSg2000', 'ACTIVSg10k', 'ACTIVSg70k', 'Hawaii', 'IEEE39', 'TwoArea', 'WECC240'];
const archives = (await readdir(join(root, geographyFolder), { withFileTypes: true }))
  .filter(entry => entry.isFile() && geographyFilename.test(entry.name)).map(entry => geographyFolder + entry.name).sort();
if (!archives.includes(naturalEarth.path)) throw new Error('Build the library geography with pnpm build:geography.');
const files = ['library.json', ...archives];
for (const name of cases) {
  files.push(name + '/' + name + '.case.json');
  for (const [folder, kind] of Object.entries(caseFolders)) {
    const path = name + '/' + folder + '/';
    const entries = await readdir(join(root, path), { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (!entry.isFile() || named(entry.name)?.kind !== kind) throw new Error('Unexpected library entry: ' + path + entry.name);
      files.push(path + entry.name);
    }
  }
  if (!files.includes(name + '/states/' + name + '.state.json')) throw new Error('Missing default state for ' + name);
}
const [mode, ...keys] = process.argv.slice(2);
const plan = mode === '--plan', prune = mode === '--prune';
if ((mode && !plan && !prune) || (prune ? !keys.length : keys.length))
  throw new Error('Use --plan, or --prune followed by the exact public keys to remove.');

// Read every input before the first write. A clean checkout lacks the full public inventory.
const digests = new Map<string, string>();
for (const path of files) digests.set(path, await fileDigest(join(root, path)));
function matches(path: string) {
  const url = new URL(path.split('/').map(encodeURIComponent).join('/'), base);
  return matchesFile(url, digests.get(path)!, path.endsWith('.pmtiles') ? 'application/vnd.pmtiles' : 'application/json');
}
const remote = await served();
const unexpected = remote.filter(path => !files.includes(path));
if (unexpected.length) console.log('Public keys outside the local inventory:\n' + unexpected.join('\n'));
if (prune && keys.some(key => !unexpected.includes(key))) throw new Error('Only listed keys outside the inventory may be pruned.');
for (const path of files) {
  if (await matches(path)) continue;
  if (prune) throw new Error('Publish and verify the current inventory before pruning: ' + path);
  console.log('Upload ' + path);
  if (plan) continue;
  r2('put', bucket + '/' + path, '--file', join(root, path), '--content-type', path.endsWith('.pmtiles') ? 'application/vnd.pmtiles' : 'application/json');
  if (!await matches(path)) throw new Error('Uploaded file could not be verified: ' + path);
}
if (!plan) {
  const listed = new Set(await served());
  for (const path of files) if (!listed.has(path)) throw new Error('Published file is missing from the listing: ' + path);
  if (prune) {
    for (const key of new Set(keys)) r2('delete', bucket + '/' + key);
    const remaining = new Set(await served());
    for (const key of keys) if (remaining.has(key)) throw new Error('Public key still listed: ' + key);
  }
}
console.log((plan ? 'Planned ' : 'Verified ') + cases.length + ' cases, their states, partitions and geography.');
