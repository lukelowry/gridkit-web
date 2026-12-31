// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CaseDocument, indexCase, indexPartition, indexState } from 'formats';
import { expect, it } from 'vitest';
import { catalog } from '../src/catalog.js';
import type { LibraryFile } from '../src/index.js';

it('packs every library file for HTTP, each fit for its case', { timeout: 60_000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'gridkit-library-')), out = join(folder, 'packed');
  try {
    execFileSync(process.execPath, [join(import.meta.dirname, '../../../library/build.ts'), out], { stdio: 'pipe' });
    const { cases, favorites } = catalog(JSON.parse(await readFile(join(out, 'index.json'), 'utf8')),
      async path => new File([await readFile(join(out, path))], path));
    expect(cases.map(entry => entry.stem)).toEqual(expect.arrayContaining(['IEEE39', 'WECC240']));
    expect(favorites.map(entry => entry.stem)).toEqual(expect.arrayContaining(['WECC240', 'IEEE39']));
    const read = async (file: LibraryFile) => {
      const bytes = new Uint8Array(await (await file.open()).arrayBuffer());
      expect(bytes).toHaveLength(file.size);
      return bytes;
    };
    for (const entry of cases) {
      const owner = new CaseDocument(indexCase(await read(entry)));
      for (const state of entry.inputs.state) expect(indexState(await read(state), owner).issues).toEqual([]);
      for (const partition of entry.inputs.partition) expect(indexPartition(await read(partition), owner).leaves.length).toBeGreaterThan(0);
    }
  } finally { await rm(folder, { recursive: true }); }
});
