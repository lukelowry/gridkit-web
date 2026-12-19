import { execFileSync } from 'node:child_process';
import { access, readFile, writeFile } from 'node:fs/promises';
import type { Config } from '../src/config.ts';
import { engineFiles } from './assets.ts';

export async function packageSolver(dist: URL): Promise<Config['solvers'][number]> {
  const repository = 'ghcr.io/birchfieldresearchgroup/gridkit-wasm';
  const tag = `${repository}:develop`;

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
    cwd: dist,
    input: `FROM ${repository}@${digest}\n`,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  for (const file of Object.keys(engineFiles))
    await access(new URL(`${engine}/${file}`, dist));
  const versions = new URL(`${engine}/versions.json`, dist);
  const components = JSON.parse(await readFile(versions, 'utf8'));
  await writeFile(versions, JSON.stringify({ ...components, Build: digest.slice('sha256:'.length) }));
  return { name: 'GridKit', kind: 'wasm', address: `${engine}/DynamicSimulation.mjs` };
}
