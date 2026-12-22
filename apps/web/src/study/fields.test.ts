import { expect, it } from 'vitest';
import { studyFormat } from 'formats';
import type { CaseSession } from 'workspace';
import { fieldAt } from './fields.svelte.js';

const study = (...types: string[]) => ({ format: studyFormat, events: types.map(type => ({ type })) }) as unknown as CaseSession['study'];

it('locates solver controls by their field key', () => {
  expect(fieldAt(study(), ['tmax'])).toBe('tmax');
  expect(fieldAt(study(), ['consistent_ic_type'])).toBe('consistent_ic_type');
  expect(fieldAt(study(), ['dt_monitor'])).toBe('dt_monitor');
});

it('shows an event issue at the event, on the first field of its action that the issue is about', () => {
  expect(fieldAt(study('fault_on', 'fault_off'), ['events', 1, 'time'])).toBe('events.1.time');
  expect(fieldAt(study('fault_on'), ['events', 0, 'impedance'])).toBe('events.0.R');
  // An action with no such field, and an event the format does not know, keep the issue's own path.
  expect(fieldAt(study('fault_off'), ['events', 0, 'impedance'])).toBe('events.0.impedance');
  expect(fieldAt(study('unknown'), ['events', 0, 'target'])).toBe('events.0.target');
});
