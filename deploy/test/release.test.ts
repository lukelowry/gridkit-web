import { hash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import metadata from '../../apps/web/package.json' with { type: 'json' };
import { manifest } from '../release.ts';

it('ties the checked web build and Worker bundles to the release commit', ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'gridkit-release-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const write = (name: string, data: string) => writeFileSync(join(dir, name), data);
  const revision = 'a'.repeat(40), digest = 'b'.repeat(64);
  write('index.html', '<code>' + metadata.version + '+' + revision.slice(0, 12) + '</code>');
  const configure = (address: string) => write('config.json', JSON.stringify({ solvers: [{ kind: 'wasm', address }] }));
  configure('engines/gridkit/' + digest + '/DynamicSimulation.mjs');
  write('gridkit-web.zip', 'web');
  write('connect.js', 'connect');
  write('library.js', 'library');

  const checked = manifest(dir, dir, revision);
  expect(checked.web).toEqual({ sha256: hash('sha256', 'web'), wasm: 'sha256:' + digest });
  expect(checked.connect.sha256).toBe(hash('sha256', 'connect'));
  expect(checked.library.sha256).toBe(hash('sha256', 'library'));
  write('connect.js', 'changed');
  expect(manifest(dir, dir, revision)).not.toEqual(checked);
  expect(() => manifest(dir, dir, 'c'.repeat(40))).toThrow('Wrong web build');
  configure('engines/gridkit/develop/DynamicSimulation.mjs');
  expect(() => manifest(dir, dir, revision)).toThrow('digest');
});
