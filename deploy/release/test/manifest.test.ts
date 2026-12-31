// @vitest-environment node
import { hash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { version } from '../../../app/version.ts';
import { manifest } from '../manifest.ts';

it('ties the checked web build to the release commit', ({ onTestFinished }) => {
  const dir = mkdtempSync(join(tmpdir(), 'gridkit-release-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const write = (name: string, data: string) => writeFileSync(join(dir, name), data);
  const revision = 'a'.repeat(40);
  write('index.html', '<meta name="gridkit-build" content="' + version + '+' + revision.slice(0, 12) + '">');
  write('gridkit-web.zip', 'web');

  const checked = manifest(dir, dir, revision);
  expect(checked.web).toEqual({ sha256: hash('sha256', 'web') });
  write('gridkit-web.zip', 'changed');
  expect(manifest(dir, dir, revision)).not.toEqual(checked);
  expect(() => manifest(dir, dir, 'c'.repeat(40))).toThrow('Wrong web build');
});
