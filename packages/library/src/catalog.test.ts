import { expect, it } from 'vitest';
import { catalogOf } from './catalog.ts';
import { parseLibraryConfig } from './config.ts';

it('lists complete cases and configured archives only', async () => {
  const config = await parseLibraryConfig(`
cases:
  favorites: [A, A, Missing]
  collections: { Areas: [region/B] }
geography:
  default: region
  sources:
    map: { file: region.pmtiles }
    lines: { url: https://example.org/tiles.json }
  views:
    region: { label: Region, layers: { map: [land], lines: [rivers] } }
`);
  const entries = ['cases/A/A.case.json', 'cases/A/states/A.peak.state.json', 'cases/B/states/B.state.json',
    'cases/A/other.case.json', 'geography/unused.pmtiles', 'notes.txt'].map(path => ({ path, size: 10 }));
  expect(() => catalogOf(entries, config)).toThrow(/Missing geography/);
  const archive = { path: 'geography/region.pmtiles', size: 20 };
  const catalog = catalogOf([archive, ...entries], config);
  expect(catalog.files).toEqual([entries[0], entries[1], archive]);
  expect(catalog.cases?.favorites).toEqual(['A', 'Missing']);
});

it.each(['favorites: [Example]', 'cases: { favorites: [../a] }', 'cases: { collections: { Favorites: [] } }',
  'cases: {}\ncases: {}', 'geography: { default: a, views: {}, sources: {} }',
  'geography: { default: a, views: { a: { label: A, layers: { b: [edges] } } }, sources: {} }',
])('rejects invalid library metadata %s', async text => {
  await expect(parseLibraryConfig(text)).rejects.toThrow();
});
