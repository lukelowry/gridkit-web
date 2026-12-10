import type { Config } from '@gridkit/workspace/config';
import { execFileSync } from 'node:child_process';
import { access, cp, rm, writeFile } from 'node:fs/promises';
import headers from '../../packages/ui/headers.json' with { type: 'json' };

const repository = 'ghcr.io/birchfieldresearchgroup/gridkit-wasm';
const tag = `${repository}:develop`;
const portable = new URL('dist/portable/', import.meta.url);
const web = new URL('dist/web/', import.meta.url);

// Resolve the tag once: the exported files and their immutable URL must identify the same image.
const manifest = execFileSync('docker', [
  'buildx', 'imagetools', 'inspect', '--format', '{{json .Manifest}}', tag,
], { encoding: 'utf8' });
const digest: unknown = JSON.parse(manifest).digest;
if (typeof digest !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(digest)) {
  throw new Error(`GHCR did not return a SHA-256 digest for ${tag}.`);
}
const engine = `engines/gridkit/${digest.slice('sha256:'.length)}`;

execFileSync('docker', [
  'buildx', 'build', '--platform', 'linux/amd64', '--output', `type=local,dest=${engine}`, '-',
], {
  cwd: portable,
  input: `FROM ${repository}@${digest}\n`,
  stdio: ['pipe', 'inherit', 'inherit'],
});
for (const file of ['DynamicSimulation.mjs', 'DynamicSimulation.wasm', 'versions.json', 'component-manifest.json'])
  await access(new URL(`${engine}/${file}`, portable));

await rm(web, { recursive: true, force: true });
await cp(portable, web, { recursive: true });
const solver = { kind: 'gridkit-wasm', module: `${engine}/DynamicSimulation.mjs` } as const;
function settings(library: string) {
  return JSON.stringify({ solver, library } satisfies Config) + '\n';
}
await writeFile(new URL('config.json', portable), settings('https://gridkit-library.lukel.workers.dev/'));
await writeFile(new URL('config.json', web), settings('api/library/'));
await writeFile(new URL('_headers', web), [
  '/*',
  ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  '/engines/gridkit/*',
  '  Cache-Control: public, max-age=31536000, immutable',
  '',
].join('\n'));
