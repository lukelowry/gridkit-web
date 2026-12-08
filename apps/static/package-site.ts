import type { Config } from '@gridkit/ui/config';
import { execFileSync } from 'node:child_process';
import { access, writeFile } from 'node:fs/promises';

// GridKit's WASM build. Bump with services/solver/Dockerfile.
const image = 'ghcr.io/birchfieldresearchgroup/gridkit-wasm:develop-perf-20261204T003610744615Z-4d069a4@sha256:0fdeca139dc8fa2d844fb9be02a017b2716321c2738bc03c5324951953b77bdd';
// Named by its digest, so a browser never runs an engine cached from another release.
const engine = `engines/gridkit/${image.split('@sha256:')[1]}`;
const dist = new URL('dist/', import.meta.url);

execFileSync('docker', [
  'buildx', 'build', '--platform', 'linux/amd64', '--output', `type=local,dest=dist/${engine}`, '-',
], {
  cwd: new URL('.', import.meta.url),
  input: `FROM ${image}\n`,
  stdio: ['pipe', 'inherit', 'inherit'],
});
for (const file of ['DynamicSimulation.mjs', 'DynamicSimulation.wasm', 'versions.json', 'component-manifest.json'])
  await access(new URL(`${engine}/${file}`, dist));

const config = {
  solver: { kind: 'gridkit-wasm', module: `${engine}/DynamicSimulation.mjs` },
  library: 'https://gridkit-library.lukel.workers.dev/',
} satisfies Config;
await writeFile(new URL('config.json', dist), JSON.stringify(config) + '\n');
