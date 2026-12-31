import { testDocument } from 'formats/test/inputs.ts';
import { expect, it } from 'vitest';
import fixture from 'formats/test/small.case.json';
import { classesOf, entriesOf } from './entries.js';
import { orderOf } from './rows.js';

it('names the places of the rows a search leaves, in the order of a sort', () => {
  const rows = entriesOf(testDocument({ ...fixture, buses: fixture.buses.map((bus, index) => index ? bus : { ...bus, number: 99 }),
    devices: fixture.devices.map((device, index) => index ? device : { ...device, ports: { bus1: 99, bus2: 2 } }) }));
  expect([...orderOf(rows, ' bus ', 'desc', place => rows[place]!.name)]).toEqual([1, 0]);
  expect([...orderOf(rows, '')]).toEqual(rows.map((_, place) => place));
  expect(rows[0]).toMatchObject({ label: '99' });
  expect(rows[2]).toMatchObject({ collection: 'devices', label: 'line-1' });
});

it('sorts numbers by value, exactly as they are, and anything else as it reads', () => {
  const [entry] = entriesOf(testDocument(fixture)), values = [0.77673471656, 0.77673471655, 10];
  const rows = values.map((_, index) => ({ ...entry!, id: String(index), label: `line-${index}` }));
  expect([...orderOf(rows, '', 'asc', place => values[place])]).toEqual([1, 0, 2]);
  expect([...orderOf(rows, 'line-2')]).toEqual([2]);
  expect([...orderOf(rows, '', 'asc', place => ['b10', 'b9', undefined][place])]).toEqual([2, 1, 0]);
});

it('lists the classes, telling apart those of one name', () => {
  const document = testDocument({ ...fixture, devices: [...fixture.devices, { ...fixture.devices[0], id: 'odd', class: 'Bus' }] });
  expect(classesOf(document).filter(row => row.label === 'Bus').map(row => [row.display, row.count, row.named])).toEqual([['Bus (Buses)', 2, true], ['Bus (Devices)', 1, false]]);
});
