import { hash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import metadata from '../../apps/web/package.json' with { type: 'json' };
import { manifest } from '../release.ts';

it('ties the checked web build and Connect bundle to the release commit', ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'gridkit-release-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const write = (name: string, data: string) => writeFileSync(join(dir, name), data);
  const revision = 'a'.repeat(40), digest = 'b'.repeat(64);
  write('index.html', '<meta name="gridkit-build" content="' + metadata.version + '+' + revision.slice(0, 12) + '">');
  const configure = (address: string) => write('config.json', JSON.stringify({ solvers: [{ kind: 'wasm', address }] }));
  configure('engines/gridkit/' + digest + '/DynamicSimulation.mjs');
  write('gridkit-web.zip', 'web');
  write('connect.js', 'connect');

  const checked = manifest(dir, dir, revision);
  expect(checked.web).toEqual({ sha256: hash('sha256', 'web'), wasm: 'sha256:' + digest });
  expect(checked.connect.sha256).toBe(hash('sha256', 'connect'));
  expect(checked.library).toBe('https://library.gridkit.us/');
  write('connect.js', 'changed');
  expect(manifest(dir, dir, revision)).not.toEqual(checked);
  expect(() => manifest(dir, dir, 'c'.repeat(40))).toThrow('Wrong web build');
  configure('engines/gridkit/develop/DynamicSimulation.mjs');
  expect(() => manifest(dir, dir, revision)).toThrow('digest');
});
