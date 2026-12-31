import { testDocument } from 'formats/test/inputs.ts';
import { expect, it } from 'vitest';
import fixture from 'formats/test/small.case.json';
import { classesOf, entriesOf } from './entries.js';
import { tableSource } from './rows.js';

it('keeps each element’s identity through a search and a sort, under its native number', () => {
  const rows = entriesOf(testDocument({ ...fixture,
    buses: fixture.buses.map((bus, index) => index ? bus : { ...bus, number: 99 }),
    devices: fixture.devices.map((device, index) => index ? device : { ...device, ports: { bus1: 99, bus2: 2 } }) }));
  const source = tableSource(rows, [entry => entry.class, entry => entry.name]), sort = { column: 1, dir: 'desc' } as const;
  expect(source.window('Bus', sort, 0, 10)).toMatchObject({ rows: [{ key: rows[1]!.id }, { key: rows[0]!.id }] });
  expect(source.locate!(rows[0]!.id, 'Bus', sort)).toBe(1);
  expect(rows[0]).toMatchObject({ label: '99' });
  expect(rows[2]).toMatchObject({ collection: 'devices', index: 0, label: 'line-1' });
});

it('sorts numbers by value, exactly as they are, and anything else as it reads', () => {
  const [entry] = entriesOf(testDocument(fixture)), values = [0.77673471656, 0.77673471655, 10];
  const rows = values.map((_, index) => ({ ...entry!, index, id: String(index), label: `line-${index}` }));
  const source = tableSource(rows, [row => values[row.index]]);
  expect(source.window('', { column: 0, dir: 'asc' }, 0, 3)).toMatchObject({ rows: [{ key: '1', cells: ['0.77673471655'] }, { key: '0' }, { key: '2' }] });
  expect(source.window('line-2', null, 0, 3)).toMatchObject({ total: 1, rows: [{ key: '2' }] });
});

it('lists the classes, telling apart those of one name', () => {
  const document = testDocument({ ...fixture, devices: [...fixture.devices, { ...fixture.devices[0], id: 'odd', class: 'Bus' }] });
  expect(classesOf(document).filter(row => row.label === 'Bus').map(row => [row.display, row.count, row.named])).toEqual([['Bus (Buses)', 2, true], ['Bus (Devices)', 1, false]]);
});
