import { testDocument } from 'formats/test/inputs.ts';
import { testModels } from 'formats/test/models.ts';
import { expect, it } from 'vitest';
import fixture from 'formats/test/small.case.json';
import { grouped, signalsOf } from './signals.js';

it('groups signals by their source in order, each choice as its caller makes it', () => {
  const groups = grouped(['derived.busFrequency', 'mon.Vm', 'mon.Va', 'name'], id => id, label => ({ label, checked: label === 'mon.Va' }));
  expect(groups.map(group => group.label)).toEqual(['Case', 'Monitor', 'Derived']);
  expect(groups[1]?.items).toEqual([{ label: 'mon.Vm', checked: false }, { label: 'mon.Va', checked: true }]);
});

it('lists a case’s fields and what a run of it can record, counted over the classes that record it', () => {
  const document = testDocument(fixture, testModels), signals = signalsOf(document);
  expect(signalsOf(document)).toBe(signals);
  const buses = signals({ collection: 'buses' });
  expect(buses.slice(0, 2).map(field => field.id)).toEqual(['uuid', 'name']);
  expect(buses.find(field => field.id === 'mon.Vm')).toMatchObject({ kind: 'number', presence: { present: 2, total: 2 } });
  expect(buses.map(field => field.id)).toContain('derived.busFrequency');
  expect(signals({ collection: 'devices' }).find(field => field.id === 'mon.p1')?.presence).toEqual({ present: 1, total: 2 });
  expect(signals({ collection: 'devices', class: 'Branch' }).map(field => field.id)).not.toContain('mon.output');
});
