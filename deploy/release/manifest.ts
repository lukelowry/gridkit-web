import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { version, buildId } from '../../app/version.ts';

// Run once on the main build and again on the downloaded artifacts before promotion.
export function manifest(directory: string, site: string, revision: string) {
  const html = readFileSync(join(site, 'index.html'), 'utf8');
  assert.match(revision, /^[0-9a-f]{40}$/);
  assert.ok(html.includes(`<meta name="gridkit-build" content="${buildId(revision)}"`), 'Wrong web build');
  return { version, revision, web: { sha256: hash('sha256', readFileSync(join(directory, 'gridkit-web.zip'))) } };
}

if (import.meta.main) {
  const [directory, site, revision] = process.argv.slice(2);
  if (!directory || !site || !revision) throw new Error('Expected artifact directory, extracted site and commit.');
  console.log(JSON.stringify(manifest(directory, site, revision), null, 2));
}
