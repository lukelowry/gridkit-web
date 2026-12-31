import { branch, eventsOf } from 'formats';
import { parseCase } from 'formats/test/files.ts';
import { testDocument } from 'formats/test/inputs.ts';
import type { Data } from 'latkit';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { beforeAll, expect, it } from 'vitest';
import ieee39 from '../../../library/cases/IEEE39/IEEE39.case.json';
import { switching, switchingTable } from './switching.js';

beforeAll(loadTestLatkit);
const document = testDocument(parseCase(JSON.stringify(ieee39)));
const [a, b] = document.rows('devices').filter(branch.matches).map(({ ref, value }) => ({ id: ref.id, device: String(value.id) })) as [{ id: string; device: string }, { id: string; device: string }];
/** Whether branch `id` is in service at `time`, as a mark reads it held. */
const inService = (data: Data, id: string, time: number) => data.get(switchingTable, id, 'inService', { at: time });

it('switches each branch at its events’ times, the last at an instant winning', () => {
  const fault = { type: 'fault_on', time: 0.5, bus: 1, R: 0, X: 0.1 };
  const data = switching(document, eventsOf({ events: [
    { type: 'out_of_service', time: 0, device: b.device }, fault, { type: 'out_of_service', time: 1, device: a.device },
    { type: 'out_of_service', time: 1.5, device: a.device }, { type: 'in_service', time: 2, device: a.device },
    { type: 'out_of_service', time: 2, device: a.device }, { type: 'in_service', time: 3, device: a.device },
  ] }), [])!;
  expect(inService(data, b.id, 0)).toBe(0);
  expect([0, 0.9, 1, 1.5, 2, 2.5, 3, 20].map(time => inService(data, a.id, time))).toEqual([1, 1, 0, 0, 0, 0, 1, 1]);
  expect(switching(document, eventsOf({ events: [fault] }), [])).toBeUndefined();
  data.destroy();
});

it('starts a branch its state takes out of service out of service, and closes it as an event does', () => {
  const data = switching(document, eventsOf({ events: [{ type: 'in_service', time: 1, device: a.device }] }), [a.device])!;
  expect([inService(data, a.id, 0), inService(data, b.id, 0), inService(data, a.id, 1)]).toEqual([0, null, 1]);
  data.destroy();
});
