import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import metadata from '../apps/web/package.json' with { type: 'json' };
import checksums from './cloudflare/library/checksums.json' with { type: 'json' };
import { bucket, candidateName } from './cloudflare/library/publish.ts';

// Run once on the main build and again on the downloaded artifacts before promotion.
export function manifest(directory: string, site: string, revision: string) {
  const { version } = metadata;
  const digest = (name: string) => hash('sha256', readFileSync(join(directory, name)));
  const html = readFileSync(join(site, 'index.html'), 'utf8');
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.ok(html.includes(version + '+' + revision.slice(0, 12) + '</code>'), 'Wrong web build');
  const { solvers } = JSON.parse(readFileSync(join(site, 'config.json'), 'utf8'));
  assert.equal(solvers.length, 1);
  assert.equal(solvers[0].kind, 'wasm');
  const engine = /^engines\/gridkit\/([0-9a-f]{64})\/DynamicSimulation\.mjs$/.exec(solvers[0].address);
  assert.ok(engine, 'Missing GridKit image digest');
  assert.equal(bucket, candidateName(checksums));
  return {
    version, revision,
    web: { sha256: digest('gridkit-web.zip'), wasm: 'sha256:' + engine[1] },
    connect: { sha256: digest('connect.js') },
    library: { sha256: digest('library.js'), bucket, indexSha256: checksums['index.json'] },
  };
}

if (import.meta.main) {
  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  console.log(JSON.stringify(manifest(process.argv[2]!, 'deploy/static/dist', revision), null, 2));
}
