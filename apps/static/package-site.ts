import type { Config } from '@gridkit/ui/config';
import { execFileSync } from 'node:child_process';
import { access, writeFile } from 'node:fs/promises';

// GridKit's WASM build. Bump with services/solver/Dockerfile.
const image = 'ghcr.io/birchfieldresearchgroup/gridkit-wasm:develop-perf-20261202T000821106355Z-9ca89d8@sha256:daa86e91925d734b2037b20443c964c7ef812d9733a9b786f949309ac9ba7a92';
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
for (const file of ['DynamicSimulation.mjs', 'DynamicSimulation.wasm']) await access(new URL(`${engine}/${file}`, dist));

const config = {
  solver: { kind: 'gridkit-wasm', module: `${engine}/DynamicSimulation.mjs` },
  library: 'https://gridkit-library.lukel.workers.dev/',
} satisfies Config;
await writeFile(new URL('config.json', dist), JSON.stringify(config) + '\n');
