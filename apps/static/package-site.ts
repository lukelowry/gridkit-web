import type { Config } from '@gridkit/workspace/config';
import { execFileSync } from 'node:child_process';
import { access, cp, rm, writeFile } from 'node:fs/promises';
import headers from '../../packages/ui/headers.json' with { type: 'json' };

// GridKit's WASM build. Bump with services/solver/Dockerfile.
const image = 'ghcr.io/birchfieldresearchgroup/gridkit-wasm:develop-perf-20261204T003610744615Z-4d069a4@sha256:0fdeca139dc8fa2d844fb9be02a017b2716321c2738bc03c5324951953b77bdd';
// Named by its digest, so a browser never runs an engine cached from another release.
const engine = `engines/gridkit/${image.split('@sha256:')[1]}`;
const portable = new URL('dist/portable/', import.meta.url);
const web = new URL('dist/web/', import.meta.url);

execFileSync('docker', [
  'buildx', 'build', '--platform', 'linux/amd64', '--output', `type=local,dest=${engine}`, '-',
], {
  cwd: portable,
  input: `FROM ${image}\n`,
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
