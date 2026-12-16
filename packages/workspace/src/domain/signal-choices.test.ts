import { expect, it } from 'vitest';
import { outputMeasure } from './measure.js';
import { signalChoices } from './signal-choices.js';
import { pinnedField, sampledField, signalLabel, type Origin } from './signals.js';

const names = new Map([['g', 'GridKit'], ['a', 'ANDES'], ['p', 'PowerWorld']]);
const input = { collection: 'buses', output: 'Vm', unit: 'p.u.' };
const command = (id: string) => ({ label: signalLabel(id), checked: false, run: () => id });

it('offers one row per field with the available sources and unique comparisons underneath', () => {
  const fields = [sampledField('Vm'), sampledField('busFrequency')];
  for (const solver of names.keys()) {
    fields.push(pinnedField({ ...input, kind: 'solver', solver }));
    if (solver !== 'a') fields.push(pinnedField({ ...input, kind: 'solver', solver, output: 'busFrequency', unit: 'Hz' }));
    for (const reference of names.keys()) {
      if (solver === reference) break;
      fields.push(pinnedField({ ...input, kind: 'error', solver, reference, measure: 'signed', anchor: null }));
    }
  }
  const menus = signalChoices(fields, id => id, command, names);
  expect(menus.map(group => group.label)).toEqual(['Monitor', 'Derived', 'Error']);
  expect(menus[0]!.items).toMatchObject([{ label: 'Vm', groups: [[
    { label: 'Follow reference' }, { label: 'GridKit' }, { label: 'ANDES' }, { label: 'PowerWorld' },
  ]] }]);
  expect(menus[1]!.items).toMatchObject([{ label: 'Bus frequency (Hz)', groups: [[
    { label: 'Follow reference' }, { label: 'GridKit' }, { label: 'PowerWorld' },
  ]] }]);
  const pairs = ['ANDES vs. GridKit', 'PowerWorld vs. GridKit', 'PowerWorld vs. ANDES'];
  expect(menus[2]!.items).toMatchObject([{ label: 'Vm', groups: [pairs.map(label => ({ label, groups: [[{ label: 'Signed' }]] }))] }]);
});

it('directly selects the only provider of a branch flow and keeps its native mapping rules', () => {
  const source: Origin = { kind: 'solver', solver: 'a', collection: 'devices', output: 'p1', unit: 'p.u.' };
  const pinned = pinnedField(source), field = sampledField(source.output);
  const [group] = signalChoices([field, pinned], id => id, command, names);
  expect(group!.items).toHaveLength(1);
  const action = group!.items[0]!;
  expect('run' in action && action.run()).toBe(pinned);
  expect(outputMeasure(pinned)).toEqual(outputMeasure(field));
});
