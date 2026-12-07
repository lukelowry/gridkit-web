import { testModels } from '../../../library/test/models.js';
import { expect, it } from 'vitest';
import ieee39 from '../../../../library/IEEE39/IEEE39.case.json';
import wecc240 from '../../../../library/WECC240/WECC240.case.json';
import { CaseDocument, parseCase } from '@gridkit/library';
import { derivedChannels, quantitiesOf } from './channels.js';
import { compile, recordableOutputs, type Channel } from '@gridkit/library/gridkit';

for (const fixture of [ieee39, wecc240]) it(`${fixture.header.case_name}: groups channel metadata without native column names`, () => {
  const document = new CaseDocument(parseCase(JSON.stringify(fixture)), testModels);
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
  const document = new CaseDocument(parseCase(JSON.stringify(ieee39)), testModels);
  const { channels } = compile(document, []);
  const derived = derivedChannels(channels);
  expect(derived.slice(0, channels.length)).toEqual(channels);
  const bus = document.rows('buses')[0]!, angle = channels.find(channel => channel.element.id === bus.ref.id && channel.output === 'Va')!;
  expect(derived.filter(channel => channel.element.id === bus.ref.id).map(channel => channel.output)).toEqual(['Va', 'Vm', 'busFrequency', 'frequencyDeviation']);
  expect(derived.find(channel => channel.element.id === bus.ref.id && channel.output === 'busFrequency'))
    .toEqual({ ...angle, output: 'busFrequency', unit: 'Hz', description: 'Bus frequency', column: `@busFrequency:${angle.column}` });
  expect(derived.filter(channel => channel.element.collection === 'devices')).toEqual(channels.filter(channel => channel.element.collection === 'devices'));
});
