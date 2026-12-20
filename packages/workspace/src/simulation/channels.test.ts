import { testDocument } from '../../../formats/test/inputs.js';
import { caseReader, type Channel } from 'formats';
import { parseCase } from '../../test/cases.js';
const { monitors } = caseReader;
import { testModels } from '../../../formats/test/models.js';
import { expect, it } from 'vitest';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import wecc240 from '../../../../library/cases/WECC240/WECC240.case.json';
import { canColorChannels, derivedChannels, overlap, quantitiesOf, recordingTables } from './channels.js';

it('keeps sparse outputs on common rows in case order with their original series colors', () => {
  const tables = new Map([['Bus', { ids: ['a', 'b', 'c', 'd'], first: 10 }]]);
  const bus = (row: number, output: string): Channel => ({
    row, output, column: row + output, element: { collection: 'buses', id: tables.get('Bus')!.ids[row]! }, unit: '', label: '',
  });
  const channels = [bus(3, 'Vm'), bus(1, 'Va'), bus(3, 'Va')];
  const { ids, rows, series } = recordingTables(tables, channels).get('Bus')!;
  expect(ids).toEqual(['b', 'd']);
  expect(channels.map(c => rows[c.row])).toEqual([1, 0, 1]);
  expect([...series]).toEqual([11, 13]);
});

for (const fixture of [ieee39, wecc240]) it(`${fixture.header.case_name}: groups channel metadata without native column names`, () => {
  const document = testDocument(caseReader.network, parseCase(JSON.stringify(fixture)), testModels);
  const channels = monitors(document, []).channels.filter(c => c.output !== 'Va')
    .map((channel, i) => ({ ...channel, column: 'channel-' + i }));
  const quantities = quantitiesOf(channels);
  expect(quantities.find(quantity => quantity.output === 'Vm')!.channels).toHaveLength(fixture.buses.length);
  expect(quantities.flatMap(quantity => quantity.channels)).toEqual(channels);
  if (fixture.header.case_name === 'WECC240') expect(quantities.find(quantity => quantity.output === 'omega')!.channels).toHaveLength(103);
  const first = channels[0]!;
  expect(quantitiesOf([first, { ...first, unit: 'V' }, { ...first, class: 'Device', element: { collection: 'devices', id: 'same-output' } }])).toHaveLength(3);
});

it('derives both frequencies of every bus whose angle a run records, each column named after the angle', () => {
  const document = testDocument(caseReader.network, parseCase(JSON.stringify(ieee39)), testModels);
  const { channels } = monitors(document, []);
  const derived = derivedChannels(channels);
  expect(derived).toHaveLength(2 * channels.filter(c => c.element.collection === 'buses' && c.output === 'Va').length);
  const bus = document.rows('buses')[0]!, angle = channels.find(channel => channel.element.id === bus.ref.id && channel.output === 'Va')!;
  expect(derived.filter(channel => channel.element.id === bus.ref.id).map(channel => channel.output)).toEqual(['busFrequency', 'frequencyDeviation']);
  expect(derived.find(channel => channel.element.id === bus.ref.id && channel.output === 'busFrequency'))
    .toEqual({ ...angle, output: 'busFrequency', unit: 'Hz', description: 'Bus frequency', column: `@busFrequency:${angle.column}` });
  expect(derived.every(channel => channel.element.collection === 'buses')).toBe(true);
});

it('pairs quantities by element, and colors a plot by a quantity of the elements it draws', () => {
  const bus = (id: string, output: string): Channel => ({ row: 0, element: { collection: 'buses', id }, column: id + output, output, unit: 'p.u.', label: id, description: output });
  const device = (id: string, type: string, output: string): Channel => ({ ...bus(id, output), element: { collection: 'devices', id }, class: type });
  const [x, y, color, spare] = quantitiesOf([bus('a', 'Vr'), bus('b', 'Vr'), bus('c', 'Vr'), bus('b', 'Vi'), bus('a', 'Vi'),
    bus('c', 'Vm'), bus('b', 'Vm'), bus('c', 'P')]);
  const [power] = quantitiesOf([device('a', 'GENROU', 'Pe')]);
  expect(overlap(x!, y!)).toBe(true);
  expect(overlap(x!, power!)).toBe(false);
  // The color reads an element both axes draw: c has no Vi.
  expect(canColorChannels(x!, y!, spare!)).toBe(false);
  expect(canColorChannels(x!, y!, color!)).toBe(true);
  expect(canColorChannels(null, x!, spare!)).toBe(true);
  expect(canColorChannels(null, x!, power!)).toBe(false);
  expect(x!.scope).toBe('Bus');
  expect(power!.scope).toBe('GENROU');
});

it('separates device classes with the same signal and keeps all bus models together', () => {
  const channel = (kind: string, id: string, bus = false): Channel => ({
    element: { collection: bus ? 'buses' : 'devices', id }, class: kind, output: bus ? 'Vm' : 'omega', unit: 'p.u.',
    label: id, column: kind + id, row: 0,
  });
  const a = channel('Genrou', 'a'), b = channel('Gensal', 'b'), c = channel('Genrou', 'c');
  const [x, y, bus] = quantitiesOf([a, b, c, channel('Bus', '1', true), channel('BusSlack', '2', true)]);
  expect(x!.channels).toEqual([a, c]);
  expect(y!.channels).toEqual([b]);
  expect(x!.key).not.toBe(y!.key);
  expect(bus!.channels).toHaveLength(2);
  expect(quantitiesOf([b])[0]!.key).toBe(y!.key);
});
