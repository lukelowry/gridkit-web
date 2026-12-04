import { testModels } from '../../../library/test/models.js';
import { expect, it } from 'vitest';
import ieee39 from '../../../../library/IEEE39/IEEE39.case.json';
import wecc240 from '../../../../library/WECC240/WECC240.case.json';
import { CaseDocument, parseCase, portsOf, type ElementRef } from '@gridkit/library';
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

it('derives each output of every element whose inputs a run records, its own and its from bus\'s, by their columns', () => {
  const document = new CaseDocument(parseCase(JSON.stringify(ieee39)), testModels);
  const { channels } = compile(document, [{ collection: 'devices', class: 'Branch', output: 'p1' }, { collection: 'devices', class: 'Branch', output: 'q1' }]);
  const derived = derivedChannels(document, channels);
  expect(derived.slice(0, channels.length)).toEqual(channels);
  const row = document.rows('devices').find(row => row.value.class === 'Branch')!, bus = document.get(portsOf(row).bus1 as ElementRef)!;
  const column = (element: ElementRef, output: string) => channels.find(channel => channel.element.id === element.id && channel.output === output)!.column;
  const own = (output: string) => derived.filter(channel => channel.element.id === row.ref.id && channel.output === output);
  expect(own('dissipatingEnergy')).toEqual([expect.objectContaining({ unit: 'p.u./s', class: 'Branch',
    column: `@dissipatingEnergy:${[column(row.ref, 'p1'), column(row.ref, 'q1'), column(bus.ref, 'Va'), column(bus.ref, 'Vm')].join(',')}` })]);
  // Losses read p2, which this run does not record.
  expect(own('loss')).toEqual([]);
  expect(derived.filter(channel => channel.element.id === bus.ref.id).map(channel => channel.output)).toEqual(['Va', 'Vm', 'busFrequency', 'frequencyDeviation']);
});
