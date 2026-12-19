import { expect, it } from 'vitest';
import { inventoryOf } from '../src/inventory.ts';

it('lists only complete cases', () => {
  const config = { cases: { favorites: ['A', 'A', 'Missing'], collections: { Areas: ['region/B'] } } };
  const entries = ['cases/A/A.case.json', 'cases/A/states/A.peak.state.json', 'cases/B/states/B.state.json',
    'cases/A/other.case.json', 'geography/unused.pmtiles', 'notes.txt'].map(path => ({ path, size: 10 }));
  const inventory = inventoryOf(entries, config);
  expect(inventory.files).toEqual([entries[0], entries[1]]);
  expect(inventory.cases?.favorites).toEqual(['A', 'Missing']);
});
