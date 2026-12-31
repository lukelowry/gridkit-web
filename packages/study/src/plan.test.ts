import type { WantedOutput } from 'formats';
import { testModels } from 'formats/test/models.ts';
import { expect, it } from 'vitest';
import { openStudy } from '../test/study.js';
import { recordingBytes } from './plan.svelte.js';

it('counts the time column and the first row, and says nothing without an interval', () => {
  expect(recordingBytes({ tmax: 10, dt_monitor: 0.01 }, 4)).toBe(40040);
  expect(recordingBytes({ tmax: 10, dt_monitor: 0.01 }, 140_000)).toBe(1_121_128_008);
  for (const dt_monitor of [undefined, 0, 1e-310]) expect(recordingBytes({ tmax: 10, dt_monitor }, 4)).toBeNull();
});

it('records the defaults and what the mappings read, until the solver file says itself', async () => {
  const mapped: WantedOutput[] = [{ collection: 'devices', class: 'Branch', output: 'p1' }];
  const { plan, study } = await openStudy({ models: testModels, mapped: () => mapped });
  const checked = () => Object.fromEntries(plan.groups.map(({ scope, signals }) => [scope, signals.filter(signal => signal.checked).map(signal => signal.name)]));
  const signal = (scope: string, name: string) => plan.groups.find(group => group.scope === scope)!.signals.find(signal => signal.name === name)!;
  expect(checked()).toEqual({ Bus: ['Vm', 'Va'], Derived: ['Bus frequency', 'Frequency deviation'], Branch: ['p1'], FutureDevice: [] });
  expect(plan.selection).toEqual({ Bus: { '*': ['Va', 'Vm'] }, Branch: { '*': ['p1'] } });
  expect([plan.wanted, plan.issue, plan.bytes]).toEqual([mapped, '', 1001 * 6 * 8]);

  // Both frequencies come and go with the angle they are derived of.
  expect(signal('Derived', 'Bus frequency')).toMatchObject({ unit: 'Hz', description: 'Remove Va and both frequencies' });
  signal('Derived', 'Bus frequency').toggle!();
  expect(study.value.monitors).toEqual({ Bus: { '*': ['Vm'] }, Branch: { '*': ['p1'] } });
  expect(plan.wanted).toEqual([]);
  expect(signal('Bus', 'Va').description).toBe('Add Va and both frequencies');
  signal('Bus', 'Vm').toggle!();
  signal('Branch', 'p1').toggle!();
  expect([plan.issue, plan.bytes]).toEqual(['Select at least one signal.', null]);
});

it('shows a signal of some elements as mixed, and refuses monitors that cannot be read', async () => {
  const { plan, study } = await openStudy({ file: { tmax: 1, dt_monitor: 0.01, events: [], monitors: { Bus: { 1: ['Va', 'Vm'] } } } });
  const vm = () => plan.groups[0]!.signals.find(signal => signal.name === 'Vm')!;
  expect([vm().checked, plan.bytes]).toEqual(['mixed', 2424]);
  vm().toggle!();
  expect([vm().checked, plan.bytes]).toEqual([true, 3232]);
  study.update({ ...study.value, monitors: { Bus: { '*': 'Vm' } } });
  expect([plan.issue, plan.bytes, vm().toggle]).toEqual(['Invalid monitors. Reopen the case with a corrected solver file.', null, undefined]);
});
