import { defaultStudy, type SolverFile } from 'formats';
import fixture from 'formats/test/small.case.json';
import { expect, it } from 'vitest';
import { openStudy } from '../test/study.js';

const [line] = fixture.devices;
/** The solver file `file` of the small case with `devices`: two lines between its buses. */
const edit = async (file: SolverFile = defaultStudy(), devices: unknown[] = [line, { ...line, id: 'line-2' }]) =>
  (await openStudy({ value: { ...fixture, devices }, file })).study;
const fault = { type: 'fault_on', bus: 1, R: 0, X: 0.01, time: 1 }, clear = { type: 'fault_off', bus: 1, time: 2 };

it('edits a copy, and leaves each file it held as it was', async () => {
  const given = { tmax: 10, events: [{ time: 1 }], future: { mode: 'A' } }, study = await edit(given), opening = study.value;
  study.setField('time', 2, 0);
  const { events } = study.value;
  study.setField('tmax', 20);
  expect(study.value).toEqual({ tmax: 20, events: [{ time: 2 }], future: { mode: 'A' } });
  expect(study.value.events).toBe(events);
  expect(opening).toEqual(given);
  expect(given.events[0]).toEqual({ time: 1 });
  expect(Reflect.set(study.value, 'tmax', 1)).toBe(false);
  expect(() => study.update({ tmax: Infinity })).toThrow('finite number');
});

it('keeps nulls and zeroes it was given until a control clears its field', async () => {
  const study = await edit({ rel_tol: null, events: [{ time: 1, X: null }], future: null });
  study.setField('rel_tol', 0);
  expect(study.value.rel_tol).toBe(0);
  study.setField('time', null, 0);
  study.setField('rel_tol', undefined);
  expect(study.value).toEqual({ events: [{ X: null }], future: null });
});

it('says what is wrong with its settings and events, and where', async () => {
  const study = await edit();
  expect([study.issues, study.eventsIssue]).toEqual([[], '']);
  study.setField('tmax', -1);
  expect(study.issueAt('tmax')).toBe('Use a positive value.');
  study.update({ tmax: 10, events: [{ ...fault, X: 0 }, { ...clear, bus: 9 }] });
  expect(study.issueAt('tmax')).toBe('');
  expect(study.issueAt('events.0.impedance')).toBe('Resistance and reactance cannot both be zero.');
  expect(study.issueAt('events.1.target')).toBe('Choose an existing bus that supports faults.');
  expect([0, 1].map(index => study.target(index)?.value.name)).toEqual(['North', undefined]);
  study.update({ tmax: 1 });
  expect(study.eventsIssue).toContain('Use [] for no events');
  expect(study.canAdd('fault_on')).toBe(false);
  expect(study.addEvent('fault_on')).toBeUndefined();
});

it('schedules an event at the first element it can act on, with the event that ends it', async () => {
  const study = await edit({ tmax: 10, events: [{ type: 'custom', time: 0.5 }, clear] });
  expect(study.addEvent('fault_on')).toBe(1);
  expect(study.events.map(({ type, time }) => [type, time])).toEqual([['custom', 0.5], ['fault_on', 1], ['fault_off', 1.15], ['fault_off', 2]]);
  expect(study.addEvent('out_of_service')).toBe(2);
  expect(study.target(2)?.value.id).toBe('line-1');
  const bare = await edit(defaultStudy(), []);
  expect(['fault_on', 'out_of_service'].map(type => bare.canAdd(type))).toEqual([true, false]);
  expect(bare.addEvent('out_of_service')).toBeUndefined();
});

it('keeps an event at its element where another type can act on it', async () => {
  const study = await edit({ tmax: 10, events: [fault] }), { document } = study.opened, [, south] = document.rows('buses'), [, second] = document.rows('devices');
  study.setTarget(0, south!.ref.id);
  study.setType(0, 'fault_off');
  expect(study.value.events).toEqual([{ type: 'fault_off', time: 1, bus: 2 }]);
  study.setType(0, 'out_of_service');
  expect(study.value.events).toEqual([{ type: 'out_of_service', time: 1, device: 'line-1' }]);
  study.setTarget(0, second!.ref.id);
  study.setType(0, 'in_service');
  expect(study.value.events).toEqual([{ type: 'in_service', time: 1, device: 'line-2' }]);
  study.setTarget(0, 'gone');
  expect(study.target(0)?.value.id).toBe('line-2');
});

it('orders and removes events without changing the file it opened with', async () => {
  const early = { ...fault, extra: { mode: 'A' } }, study = await edit({ events: [clear, early] }), opening = study.value;
  study.sortEvents();
  expect(study.value.events).toEqual([early, clear]);
  study.removeEvent(1);
  expect(study.value.events).toEqual([early]);
  expect(opening.events).toEqual([clear, early]);
});
