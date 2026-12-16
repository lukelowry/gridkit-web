import { parseCase } from '../cases.js';
import { formats } from 'gridkit-adapter';
const { compile } = formats.reader;
import { testModels } from '../../../solver/test/models.js';
import { expect, it } from 'vitest';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import wecc240 from '../../../../library/cases/WECC240/WECC240.case.json';
import { CaseDocument, recordableOutputs, type Channel } from 'solver';
import { canColorChannels, derivedChannels, overlap, quantitiesOf, tablesOf } from '../../src/simulation/channels.js';

for (const fixture of [ieee39, wecc240]) it(`${fixture.header.case_name}: groups channel metadata without native column names`, () => {
  const document = new CaseDocument(formats.reader.network, parseCase(JSON.stringify(fixture)), testModels);
  const channels: Channel[] = [];
  for (const collection of ['buses', 'devices'] as const) for (const row of document.rows(collection)) {
    const outputs = recordableOutputs(document, { collection, class: String(row.value.class) });
    const recorded = collection === 'buses' ? ['Vm'] : row.value.mon ?? [];
    for (const name of recorded as string[]) {
      const output = outputs.find(output => output.name.toLowerCase() === name.toLowerCase())!;
      channels.push({ column: `channel-${channels.length}`, element: row.ref, output: output.name, unit: output.units, description: output.description, label: String(row.value.id ?? row.value.number) });
    }
  }
  const quantities = quantitiesOf(channels);
  expect(quantities.find(quantity => quantity.output === 'Vm')!.channels).toHaveLength(fixture.buses.length);
  expect(quantities.flatMap(quantity => quantity.channels)).toEqual(channels);
  if (fixture.header.case_name === 'WECC240') expect(quantities.find(quantity => quantity.output === 'omega')!.channels).toHaveLength(103);
  const first = channels[0]!;
  expect(quantitiesOf([first, { ...first, unit: 'V' }, { ...first, element: { collection: 'devices', id: 'same-output' } }])).toHaveLength(3);
});

it('derives both frequencies of every bus whose angle a run records, each column named after the angle', () => {
  const document = new CaseDocument(formats.reader.network, parseCase(JSON.stringify(ieee39)), testModels);
  const { channels } = compile(document, []);
  const derived = derivedChannels(channels);
  expect(derived).toHaveLength(2 * channels.filter(c => c.element.collection === 'buses' && c.output === 'Va').length);
  const bus = document.rows('buses')[0]!, angle = channels.find(channel => channel.element.id === bus.ref.id && channel.output === 'Va')!;
  expect(derived.filter(channel => channel.element.id === bus.ref.id).map(channel => channel.output)).toEqual(['busFrequency', 'frequencyDeviation']);
  expect(derived.find(channel => channel.element.id === bus.ref.id && channel.output === 'busFrequency'))
    .toEqual({ ...angle, output: 'busFrequency', unit: 'Hz', description: 'Bus frequency', column: `@busFrequency:${angle.column}` });
  expect(derived.every(channel => channel.element.collection === 'buses')).toBe(true);
});

it('pairs quantities by element, and colors a plot by a quantity of the elements it draws', () => {
  const bus = (id: string, output: string): Channel => ({ element: { collection: 'buses', id }, column: id + output, output, unit: 'p.u.', label: id, description: output });
  const device = (id: string, type: string, output: string): Channel => ({ ...bus(id, output), element: { collection: 'devices', id }, class: type });
  const [x, y, color, spare] = quantitiesOf([bus('a', 'Vr'), bus('b', 'Vr'), bus('c', 'Vr'), bus('b', 'Vi'), bus('a', 'Vi'),
    bus('c', 'Vm'), bus('b', 'Vm'), bus('c', 'P')]);
  const [power] = quantitiesOf([device('a', 'GENROU', 'Pe'), device('b', 'GENCLS', 'Pe')]);
  expect(overlap(x!, y!)).toBe(true);
  expect(overlap(x!, power!)).toBe(false);
  // The color reads an element both axes draw: c has no Vi.
  expect(canColorChannels(x!, y!, spare!)).toBe(false);
  expect(canColorChannels(x!, y!, color!)).toBe(true);
  expect(canColorChannels(null, x!, spare!)).toBe(true);
  expect(canColorChannels(null, x!, power!)).toBe(false);
  expect(tablesOf(x!)).toEqual(['Bus']);
  expect(tablesOf(power!)).toEqual(['GENROU', 'GENCLS']);
});
