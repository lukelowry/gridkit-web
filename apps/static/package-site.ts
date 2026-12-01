import type { Config } from '@gridkit/ui/config';
import headers from '@gridkit/ui/headers.json' with { type: 'json' };
import { execFileSync } from 'node:child_process';
import { access, writeFile } from 'node:fs/promises';

// GridKit develop @ 1e754cd. Bump with services/solver/Dockerfile.
const digest = '2fe50c9ce87c764555f8c15f8f50a9b0f8d5d90fd087559d847b1b0564f4258a';
const engine = `engines/gridkit/${digest}`;
const dist = new URL('dist/', import.meta.url);

execFileSync('docker', [
  'buildx', 'build', '--platform', 'linux/amd64', '--output', `type=local,dest=dist/${engine}`, '-',
], {
  cwd: new URL('.', import.meta.url),
  input: `FROM ghcr.io/birchfieldresearchgroup/gridkit-wasm@sha256:${digest}\n`,
  stdio: ['pipe', 'inherit', 'inherit'],
});
for (const file of ['DynamicSimulation.mjs', 'DynamicSimulation.wasm']) await access(new URL(`${engine}/${file}`, dist));

const config = {
  solver: { kind: 'gridkit-wasm', module: `${engine}/DynamicSimulation.mjs` },
  library: 'https://gridkit-library.lukel.workers.dev/',
} satisfies Config;
await writeFile(new URL('config.json', dist), JSON.stringify(config) + '\n');

const immutable = '  Cache-Control: public, max-age=31536000, immutable';
await writeFile(new URL('_headers', dist), [
  '/*', ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`),
  '/assets/*', immutable, '/engines/*', immutable, '',
].join('\n'));
