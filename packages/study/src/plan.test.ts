import { targetKey, type WantedOutput } from 'formats';
import { testModels } from 'formats/test/models.ts';
import { expect, it } from 'vitest';
import { openStudy } from '../test/study.js';

it('records the defaults or what the solver file says, and what is mapped', async () => {
  const mapped: WantedOutput[] = [{ collection: 'devices', class: 'Branch', output: 'p1' }];
  const { plan, study } = await openStudy({ models: testModels, mapped: () => mapped });
  const checked = () => Object.fromEntries(plan.groups.map(({ scope, signals }) => [scope, signals.filter(signal => signal.checked).map(signal => signal.name)]));
  const signal = (scope: string, name: string) => plan.groups.find(group => group.scope === scope)!.signals.find(signal => signal.name === name)!;
  expect(checked()).toEqual({ Bus: ['Vm', 'Va'], Derived: ['Bus frequency', 'Frequency deviation'], Branch: ['p1'], FutureDevice: [] });
  expect([plan.wanted, plan.issue, plan.bytes]).toEqual([mapped, '', 1001 * 6 * 8]);

  // Both frequencies come and go with the angle they are derived of.
  expect(signal('Derived', 'Bus frequency')).toMatchObject({ unit: 'Hz', description: 'Remove Va and both frequencies' });
  signal('Derived', 'Bus frequency').toggle!();
  expect(study.value.monitors).toEqual({ Bus: { '*': ['Vm'] } });
  expect(checked()).toEqual({ Bus: ['Vm'], Derived: [], Branch: ['p1'], FutureDevice: [] });
  expect(plan.outputsByTarget).toEqual(new Map([[targetKey({ collection: 'buses' }), new Set(['Vm'])],
    [targetKey({ collection: 'devices', class: 'Branch' }), new Set(['p1'])], [targetKey({ collection: 'devices', class: 'FutureDevice' }), new Set()]]));
  expect(signal('Branch', 'p1')).toMatchObject({ checked: true, mapped: true, toggle: undefined });
  expect(signal('Bus', 'Va').description).toBe('Add Va and both frequencies');
  signal('Bus', 'Vm').toggle!();
  expect([checked().Branch, plan.issue]).toEqual([['p1'], '']);
});

it('shows a signal of some elements as mixed, and refuses monitors that cannot be read', async () => {
  const { plan, study } = await openStudy({ file: { tmax: 1, dt_monitor: 0.01, events: [], monitors: { Bus: { 1: ['Va', 'Vm'] } } } });
  const vm = () => plan.groups[0]!.signals.find(signal => signal.name === 'Vm')!;
  expect([vm().checked, plan.bytes]).toEqual(['mixed', 2424]);
  // One that some elements record is there to map, with what derives of it.
  expect([...plan.outputsByTarget.get(targetKey({ collection: 'buses' }))!].sort()).toEqual(['Va', 'Vm', 'busFrequency', 'frequencyDeviation']);
  vm().toggle!();
  expect([vm().checked, plan.bytes]).toEqual([true, 3232]);
  study.update({ ...study.value, monitors: { Bus: { '*': 'Vm' } } });
  expect([plan.issue, plan.bytes, vm().toggle]).toEqual(['Invalid monitors. Reopen the case with a corrected solver file.', null, undefined]);
});
