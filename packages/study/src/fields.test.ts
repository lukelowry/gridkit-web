import { eventsOf } from 'formats';
import { expect, it } from 'vitest';
import { fieldAt } from './fields.js';

const study = (...types: string[]) => ({ events: eventsOf({ events: types.map(type => ({ type })) }) });

it('finds the control of a setting by its key', () => {
  for (const key of ['tmax', 'max_order', 'dt_monitor']) expect(fieldAt(study(), [key])).toBe(key);
});

it('finds an event issue at the event, on the first field of its type that the issue is about', () => {
  expect(fieldAt(study('fault_on', 'fault_off'), ['events', 1, 'time'])).toBe('events.1.time');
  expect(fieldAt(study('fault_on'), ['events', 0, 'impedance'])).toBe('events.0.R');
  // A type with no such field, and one unknown here, keep the issue's own path.
  expect(fieldAt(study('fault_off'), ['events', 0, 'impedance'])).toBe('events.0.impedance');
  expect(fieldAt(study('unknown'), ['events', 0, 'target'])).toBe('events.0.target');
});
