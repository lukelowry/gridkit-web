import { parseCase } from '../cases.js';
import { formats } from 'gridkit-adapter';
const { switchable } = formats.study;
import { loadTestLatkit } from '../latkit.js';
import { beforeAll, expect, it } from 'vitest';
import type { Data } from 'latkit';
import { CaseDocument } from 'solver';
import { branchStateTable, switching } from '../../src/simulation/branches.js';
import ieee39 from '../../../../library/cases/IEEE39/IEEE39.case.json';
import wecc240 from '../../../../library/cases/WECC240/WECC240.case.json';

beforeAll(loadTestLatkit);

/** Whether branch `id` is in service at `time`, as a mark reads it held. */
const inService = (data: Data, id: string, time: number) => data.get(branchStateTable, id, 'inService', { at: time });

for (const input of [ieee39, wecc240]) it(`${input.header.case_name}: switches each branch by snapshot identity at its events' times`, () => {
  const document = new CaseDocument(formats.reader.network, parseCase(JSON.stringify(input)));
  const rows = document.rows('devices').filter(switchable), [a, b] = rows;
  const branches = new Map(rows.map(row => [String(row.value.id), row.ref.id]));
  const events = [
    { type: 'out_of_service', time: 0, device: String(b!.value.id) },
    { type: 'fault_on', time: 0.5, bus: 1, R: 0, X: 0.1 },
    { type: 'out_of_service', time: 1, device: String(a!.value.id) },
    { type: 'out_of_service', time: 1.5, device: String(a!.value.id) },
    { type: 'in_service', time: 2, device: String(a!.value.id) },
    { type: 'out_of_service', time: 2, device: String(a!.value.id) },
    { type: 'in_service', time: 3, device: String(a!.value.id) },
  ];
  const data = switching(branches, formats.study.events({ events }), new Set());
  // Editing the next study or replacing its branch lookup cannot change the run's.
  events[2]!.time = 100; branches.clear();
  expect(inService(data, b!.ref.id, 0)).toBe(0);
  expect([0, 0.9, 1, 1.5, 2, 2.5, 3, 20].map(time => inService(data, a!.ref.id, time))).toEqual([1, 1, 0, 0, 0, 0, 1, 1]);
  expect(rows.slice(2).every(row => inService(data, row.ref.id, 3) === 1)).toBe(true);
  data.destroy();
});

it('starts a branch its state takes out of service out of service, and closes it as an event does', () => {
  const document = new CaseDocument(formats.reader.network, parseCase(JSON.stringify(ieee39)));
  const rows = document.rows('devices').filter(switchable), [a, b] = rows;
  const branches = new Map(rows.map(row => [String(row.value.id), row.ref.id]));
  const data = switching(branches, formats.study.events({ events: [{ type: 'in_service', time: 1, device: String(a!.value.id) }] }), new Set([a!.ref.id]));
  expect(inService(data, a!.ref.id, 0)).toBe(0); expect(inService(data, b!.ref.id, 0)).toBe(1);
  expect(inService(data, a!.ref.id, 1)).toBe(1);
  data.destroy();
});
