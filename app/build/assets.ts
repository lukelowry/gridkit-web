import assert from 'node:assert/strict';
import { hash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

export const engineFiles = {
  'DynamicSimulation.mjs': /^(text|application)\/javascript$/,
  'DynamicSimulation.wasm': /^application\/wasm$/,
  'versions.json': /^application\/json$/,
  'component-manifest.json': /^application\/json$/,
};

export async function geography(dist: URL) {
  const assets = new URL('assets/', dist);
  const maps = (await readdir(assets)).filter(name => name.endsWith('.pmtiles'));
  assert.equal(maps.length, 1, 'Expected one bundled map');
  const name = maps[0]!;
  assert.match(name, /^natural-earth-50m-[\w-]+\.pmtiles$/);
  const bytes = await readFile(new URL(name, assets));
  assert.equal(hash('sha256', bytes), '5d51114ff55edae847f108390fdd50f5ae13ea7b2e93d426f3d6f0f3b7b4d8b7', name);
  return { path: 'assets/' + name, bytes };
}
