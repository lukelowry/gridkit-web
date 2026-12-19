import { testDocument, testState } from '../../../solver/test/inputs.js';
import { caseReader } from 'solver';
import { parseCase } from '../cases.js';
import { expect, it, vi } from 'vitest';
import fixture from '../../../solver/test/small.case.json';
import { entriesOf } from '../../src/domain/entries.js';
import type { RunValues } from '../../src/results/values.svelte.js';
import { modelColumns, monitorColumns, stateColumns } from '../../src/table/columns.js';
import { inspectState } from '../../src/case/worker.js';

const document = testDocument(caseReader.network, parseCase(JSON.stringify(fixture)));
const entries = entriesOf(document), [north, south] = entries.filter(entry => entry.collection === 'buses');
const line = entries.find(entry => entry.class === 'Branch')!, bus = { collection: 'buses', class: 'Bus' } as const;

it('tables the case: connections by number, then parameters, in the model order, built once per class', () => {
  const of = modelColumns(document), columns = of(line);
  expect(columns.slice(0, 4).map(column => [column.key, column.group])).toEqual([
    ['ports.bus1', 'Connections'], ['ports.bus2', 'Connections'], ['params.R', 'Parameters'], ['params.X', 'Parameters']]);
  expect(columns.slice(0, 3).map(column => column.read(line))).toEqual([1, 2, 0.01]);
  expect(of(line)).toBe(columns);
});

it('tables the state by element, and nothing without one', async () => {
  const state = await testState({ header: {}, buses: { 1: { Vr: 1.02, Vi: -0.01 } }, devices: {} });
  const read = vi.fn(state.read);
  const columns = stateColumns(inspectState(document, state, 0), read)(bus);
  expect(columns.map(column => [column.key, column.group])).toEqual([['state.Vr', 'State'], ['state.Vi', 'State']]);
  expect(columns.map(column => column.read(north!))).toEqual([1.02, -0.01]);
  expect(columns.map(column => column.read(south!))).toEqual([undefined, undefined]);
  expect(read).toHaveBeenCalledTimes(2);
  expect(stateColumns(null)(bus)).toEqual([]);
});

it('tables what a run recorded of the class shown, and nothing of another', () => {
  const values: RunValues = { target: bus, at: 1, outputs: ['Vm', 'Va'], rows: new Map([[north!.id, 0]]), values: Float64Array.of(0.98, -4) };
  const columns = monitorColumns(document, values, bus).filter(column => !column.availableOnly);
  expect(columns.map(column => [column.key, column.group])).toEqual([['mon.Vm', 'Monitor'], ['mon.Va', 'Monitor']]);
  expect(columns.map(column => column.read(north!))).toEqual([0.98, -4]);
  expect(monitorColumns(document, values, line).every(column => column.availableOnly)).toBe(true);
  expect(monitorColumns(document, null, bus)).toContainEqual(expect.objectContaining({ key: 'mon.Vm', availableOnly: true }));
});
