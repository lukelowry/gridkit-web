import { expect, it } from 'vitest';
import { CaseDocument, parseCase, parseState } from '@gridkit/library';
import fixture from '../../../library/test/small.case.json';
import { entriesOf } from '../domain/entries.js';
import type { RunValues } from '../simulation/values.svelte.js';
import { parameterColumns, simulationColumns, stateColumns } from './columns.js';

const document = new CaseDocument(parseCase(JSON.stringify(fixture)));
const entries = entriesOf(document), [north, south] = entries.filter(entry => entry.collection === 'buses');
const line = entries.find(entry => entry.class === 'Branch')!, bus = { collection: 'buses', class: 'Bus' } as const;

it('tables the case: connections by number, then parameters, in the model order, built once per class', () => {
  const of = parameterColumns(document), columns = of(line);
  expect(columns.slice(0, 4).map(column => [column.key, column.group])).toEqual([
    ['ports.bus1', 'Connections'], ['ports.bus2', 'Connections'], ['params.R', 'Parameters'], ['params.X', 'Parameters']]);
  expect(columns.slice(0, 3).map(column => column.read(line))).toEqual([1, 2, 0.01]);
  expect(of(line)).toBe(columns);
});

it('tables the state by element, and nothing without one', () => {
  const state = parseState(JSON.stringify({ header: {}, buses: { 1: { Vr: 1.02, Vi: -0.01 } }, devices: {} }));
  const columns = stateColumns(document, state)(bus);
  expect(columns.map(column => [column.key, column.group])).toEqual([['state.Vr', 'State'], ['state.Vi', 'State']]);
  expect(columns.map(column => column.read(north!))).toEqual([1.02, -0.01]);
  expect(columns.map(column => column.read(south!))).toEqual([undefined, undefined]);
  expect(stateColumns(document, null)(bus)).toEqual([]);
});

it('tables what a run recorded of the class shown, and nothing of another', () => {
  const values: RunValues = { target: bus, at: 1, outputs: ['Vm', 'Va'], value: (id, output) => id === north!.id ? [0.98, -4][output] : undefined };
  const columns = simulationColumns(values, bus);
  expect(columns.map(column => [column.key, column.group])).toEqual([['simulation.Vm', 'Simulation'], ['simulation.Va', 'Simulation']]);
  expect(columns.map(column => column.read(north!))).toEqual([0.98, -4]);
  expect(simulationColumns(values, { collection: 'devices', class: 'Branch' })).toEqual([]);
  expect(simulationColumns(null, bus)).toEqual([]);
});
