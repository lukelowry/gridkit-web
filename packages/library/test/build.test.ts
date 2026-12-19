import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { decodeInput } from 'solver/messagepack';
import { buildLibrary } from '../build.ts';
import { catalog } from '../src/catalog.ts';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'gridkit-library-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, 'source'), out = join(dir, 'out');
  await mkdir(root);
  return { root, out };
}

it('packs only JSON sources for indexed cases and lists their binary sizes', async () => {
  const { root, out } = await fixture();
  const paths = ['cases/West/A/A.case.json', 'cases/West/A/partitions/A.partition.json', 'cases/West/A/states/A.state.json'];
  const data = { name: 'Río 北', ports: [1, 2], value: 0.1234567890123456, active: true };
  for (const path of [...paths, 'cases/West/A/README.md', 'cases/West/A/A.solver.json', 'cases/West/A/states/B.state.json',
    'cases/.hidden/B/B.case.json', 'cases/B/states/B.state.json', 'cases/West/A/other.case.json', 'cases/West/A/states/A.other.state.msgpack']) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), paths.includes(path) ? JSON.stringify(data) : 'ignored');
  }
  await writeFile(join(root, 'library.yml'), 'cases: { favorites: [West/A, Missing] }');
  await buildLibrary(root, out);
  const index = JSON.parse(await readFile(join(out, 'index.json'), 'utf8'));
  expect(index.files.map((file: { path: string }) => file.path)).toEqual(paths.map(path => path.replace(/\.json$/, '.msgpack')));
  expect(catalog(index).favorites.map(entry => entry.stem)).toEqual(['A']);
  for (const { path, size } of index.files) {
    const bytes = await readFile(join(out, path));
    expect(size).toBe(bytes.byteLength);
    expect(decodeInput(bytes, 'input')).toEqual(data);
  }
  for (const path of paths) expect(await readFile(join(root, path), 'utf8')).toBe(JSON.stringify(data));
  const files = await readdir(out, { recursive: true, withFileTypes: true });
  expect(files.filter(f => f.isFile()).map(f => f.name).sort()).toEqual(['A.case.msgpack', 'A.partition.msgpack', 'A.state.msgpack', 'index.json']);
  await expect(buildLibrary(root, out)).rejects.toMatchObject({ code: 'EEXIST' });
});

it('identifies invalid JSON by its source path', async () => {
  const { root, out } = await fixture();
  await mkdir(join(root, 'cases/A'), { recursive: true });
  await writeFile(join(root, 'cases/A/A.case.json'), '{');
  await expect(buildLibrary(root, out)).rejects.toThrow('cases/A/A.case.json');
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
