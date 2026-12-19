import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { buildLibrary } from '../build.ts';
import { catalog } from '../src/catalog.ts';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'gridkit-library-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'source'), out = join(dir, 'out');
  await mkdir(root);
  return { root, out };
}

it('copies only the complete cases it indexes and preserves file bytes', async () => {
  const { root, out } = await fixture();
  const paths = ['cases/West/A/A.case.json', 'cases/West/A/partitions/A.partition.json', 'cases/West/A/states/A.state.json'];
  for (const path of [...paths, 'cases/West/A/README.md', 'cases/West/A/A.solver.json', 'cases/West/A/states/B.state.json',
    'cases/.hidden/B/B.case.json', 'cases/B/states/B.state.json', 'cases/West/A/other.case.json']) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), '"µ"');
  }
  await writeFile(join(root, 'library.yml'), 'cases: { favorites: [West/A, Missing] }');
  await buildLibrary(root, out);
  const index = JSON.parse(await readFile(join(out, 'index.json'), 'utf8'));
  expect(index.files).toEqual(paths.map(path => ({ path, size: 4 })));
  expect(catalog(index).favorites.map(entry => entry.stem)).toEqual(['A']);
  for (const path of paths) expect(await readFile(join(out, path), 'utf8')).toBe('"µ"');
  const files = await readdir(out, { recursive: true, withFileTypes: true });
  expect(files.filter(f => f.isFile()).map(f => f.name).sort()).toEqual(['A.case.json', 'A.partition.json', 'A.state.json', 'index.json']);
  await expect(buildLibrary(root, out)).rejects.toMatchObject({ code: 'EEXIST' });
});

it('supports an empty library without metadata', async () => {
  const { root, out } = await fixture();
  await buildLibrary(root, out);
  expect(JSON.parse(await readFile(join(out, 'index.json'), 'utf8'))).toEqual({ files: [] });
});

it.each(['cases: {}\ncases: {}', 'favorites: [A]', 'cases: { favorites: [../A] }'])('rejects invalid metadata %s', async text => {
  const { root, out } = await fixture();
  await writeFile(join(root, 'library.yml'), text);
  await expect(buildLibrary(root, out)).rejects.toThrow();
});
