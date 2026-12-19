import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { version, buildId } from '../../apps/version.ts';

// Run once on the main build and again on the downloaded artifacts before promotion.
export function manifest(directory: string, site: string, revision: string) {
  const digest = (name: string) => hash('sha256', readFileSync(join(directory, name)));
  const html = readFileSync(join(site, 'index.html'), 'utf8');
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.ok(html.includes(`<meta name="gridkit-build" content="${buildId(revision)}"`), 'Wrong web build');
  const { solvers } = JSON.parse(readFileSync(join(site, 'config.json'), 'utf8'));
  assert.equal(solvers.length, 1);
  assert.equal(solvers[0].kind, 'wasm');
  const engine = /^engines\/gridkit\/([0-9a-f]{64})\/DynamicSimulation\.mjs$/.exec(solvers[0].address);
  assert.ok(engine, 'Missing GridKit image digest');
  return {
    version, revision,
    web: { sha256: digest('gridkit-web.zip'), wasm: 'sha256:' + engine[1] },
    connect: { sha256: digest('connect.js') },
  };
}

if (import.meta.main) {
  const [directory, site, revision] = process.argv.slice(2);
  if (!directory || !site || !revision) throw new Error('Expected artifact directory, extracted site and commit.');
  console.log(JSON.stringify(manifest(directory, site, revision), null, 2));
}
