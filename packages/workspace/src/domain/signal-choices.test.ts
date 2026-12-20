import { expect, it } from 'vitest';
import { signalChoices } from './signal-choices.js';

it('groups signals in source order while preserving the selected output', () => {
  const groups = signalChoices(['derived.busFrequency', 'mon.Vm', 'mon.Va', 'name'], id => id,
    label => ({ label, checked: label === 'mon.Va', run() {} }));
  expect(groups.map(group => group.label)).toEqual(['Case', 'Monitor', 'Derived']);
  expect(groups[1]?.items).toMatchObject([{ label: 'mon.Vm', checked: false }, { label: 'mon.Va', checked: true }]);
});
