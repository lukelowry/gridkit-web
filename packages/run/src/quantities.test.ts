import { targetKey, type Case } from 'formats';
import { parseCase } from 'formats/test/files.ts';
import { emptyCase, testDocument } from 'formats/test/inputs.ts';
import { testModels } from 'formats/test/models.ts';
import type { RecordedFields } from 'solver';
import { expect, it } from 'vitest';
import ieee39 from '../../../library/cases/IEEE39/IEEE39.case.json';
import { branchesOf, columnOf, groupsOf, groupTable, outputsByTarget, overlap, quantitiesOf } from './quantities.js';

const quantities = (value: unknown, fields: RecordedFields) => {
  const document = testDocument(parseCase(JSON.stringify(value)), testModels), all = quantitiesOf(document, fields);
  return { document, all, of: (output: string) => all.find(quantity => quantity.output === output)! };
};

it('places recorded values on case rows, however GridKit orders them', () => {
  // As a partition does: neither entry follows the case, and each records other buses.
  const { all, of, document } = quantities(ieee39, [
    { class: 'Bus', variables: ['Va', 'Vm'], ids: ['39', '2', '7'] }, { class: 'Bus', variables: ['Vr'], ids: ['5', '2'] }]);
  expect(all.map(({ output, count }) => [output, count])).toEqual([['Va', 3], ['Vm', 3], ['Vr', 2], ['busFrequency', 3], ['frequencyDeviation', 3]]);
  const { table } = of('Va');
  expect(new Set(all.map(quantity => quantity.table)).size).toBe(1);
  expect(table.ids).toEqual([2, 5, 7, 39].map(number => document.find('buses', number)!.id));
  // Series keep the colors of the whole case.
  expect([...table.series]).toEqual([2, 5, 7, 39].map(number => ieee39.buses.findIndex(bus => bus.number === number)));
  expect(all.map(({ columns }) => [...columns])).toEqual([[1, -1, 2, 0], [4, -1, 5, 3], [7, 6, -1, -1], [9, -1, 10, 8], [12, -1, 13, 11]]);
  const bus = document.find('buses', 39)!;
  expect(columnOf(of('Vm'), bus)).toBe(3);
  expect(columnOf(of('Vm'), { ...bus, collection: 'devices' })).toBe(-1);
  expect(columnOf(of('Vm'), { ...bus, id: 'missing' })).toBe(-1);
});

it('lists buses first and derived outputs last, each named as its model names it', () => {
  const generators = ieee39.devices.filter(device => device.class === 'Genrou').map(device => String(device.id)), line = String(ieee39.devices.find(device => device.class === 'Branch')!.id);
  const { all } = quantities(ieee39, [{ class: 'Genrou', variables: ['omega'], ids: generators }, { class: 'Branch', variables: ['p1'], ids: [line] }, { class: 'Bus', variables: ['Va'], ids: ['1'] }]);
  expect(all[0]!.output).toBe('Va');
  expect(all.slice(-2).map(({ output, label, unit }) => [output, label, unit])).toEqual([['busFrequency', 'Bus frequency', 'Hz'], ['frequencyDeviation', 'Frequency deviation', 'Hz']]);
  expect(all.find(({ output }) => output === 'omega')).toMatchObject({ label: 'Rotor speed', count: generators.length });
  expect(new Set(all.map(({ key }) => key)).size).toBe(all.length);
});

it('holds what every class that joins two buses recorded in one table, and adds none where one class does', () => {
  const [line] = ieee39.devices.filter(device => device.class === 'Branch'), at = ieee39.devices.indexOf(line!);
  const devices = ieee39.devices.with(at, { ...line!, class: 'Vhvdc1' }), others = devices.filter(device => device.class === 'Branch').slice(0, 2).map(device => String(device.id));
  const { all, document } = quantities({ ...ieee39, devices }, [
    { class: 'Branch', variables: ['p1', 'q1'], ids: others }, { class: 'Vhvdc1', variables: ['p1'], ids: [String(line!.id)] }, { class: 'Bus', variables: ['Vm'], ids: ['1'] }]);
  const branches = branchesOf(document, all), ids = [...others, String(line!.id)].map(id => document.find('devices', id)!.id);
  expect(branches.map(({ table, output }) => [table.name, output])).toEqual([['branches', 'p1'], ['branches', 'q1']]);
  const { table } = branches[0]!, columns = (output: number) => Object.fromEntries(table.ids.map((id, row) => [id, branches[output]!.columns[row]]));
  expect(columns(0)).toEqual({ [ids[0]!]: 0, [ids[1]!]: 1, [ids[2]!]: 4 });
  expect(columns(1)).toEqual({ [ids[0]!]: 2, [ids[1]!]: 3, [ids[2]!]: -1 });
  const alone = quantities(ieee39, [{ class: 'Branch', variables: ['p1'], ids: [String(line!.id)] }]);
  expect(branchesOf(alone.document, alone.all)).toEqual([]);
});

it('says which outputs each bus class records, and refuses an element the case does not hold', () => {
  const value: Case = { ...emptyCase(), buses: [1, 2, 3].map(number => ({ class: number === 2 ? 'BusInfinite' : 'Bus', number, name: '', params: {} })) };
  const { all, of, document } = quantities(value, [{ class: 'Bus', variables: ['Vm'], ids: ['1', '2'] }, { class: 'Bus', variables: ['Vr'], ids: ['2'] }]);
  expect(outputsByTarget(all)).toEqual(new Map([
    [targetKey({ collection: 'buses' }), new Set(['Vm', 'Vr'])], [targetKey({ collection: 'buses', class: 'Bus' }), new Set(['Vm'])],
    [targetKey({ collection: 'buses', class: 'BusInfinite' }), new Set(['Vm', 'Vr'])]]));
  expect([...of('Vm').table.classes].map(([kind, rows]) => [kind, [...rows]])).toEqual([['Bus', [0]], ['BusInfinite', [1]]]);
  expect(() => quantitiesOf(document, [{ class: 'Bus', variables: ['Vm'], ids: ['4'] }])).toThrow('The recording names Bus 4');
});

it('draws together only quantities of one table that share an element', () => {
  const { of } = quantities(ieee39, [{ class: 'Branch', variables: ['p1'], ids: [String(ieee39.devices.find(device => device.class === 'Branch')!.id)] },
    { class: 'Bus', variables: ['Vi'], ids: ['1', '2'] }, { class: 'Bus', variables: ['Vm'], ids: ['3', '2'] }, { class: 'Bus', variables: ['Vr'], ids: ['1', '3'] }]);
  expect(overlap(of('Vi'), of('Vm'))).toBe(true);
  expect(overlap(of('Vi'), of('p1'))).toBe(false);
  // Each pair shares a bus, and no bus has all three.
  expect(overlap(of('Vr'), of('Vi'))).toBe(true);
  expect(overlap(of('Vr'), of('Vi'), of('Vm'))).toBe(false);
});

it('groups what a quantity records together or by class, and shares a table between equal groups', () => {
  const buses = ieee39.buses.map((bus, i) => i === 1 ? { ...bus, class: 'BusInfinite' } : bus), [a, b, c] = buses.map(bus => String(bus.number)) as [string, string, string];
  const { of } = quantities({ ...ieee39, buses }, [{ class: 'Bus', variables: ['Va'], ids: [c, a] }, { class: 'Bus', variables: ['Vm'], ids: [c, b, a] }]);
  const groups = (by: 'all' | 'class', output = 'Vm') => groupsOf(of(output), by).map(({ label, columns }) => [label, [...columns]]);
  expect(groups('all')).toEqual([['Bus', [4, 3, 2]]]);
  expect(groups('class')).toEqual([['Bus', [4, 2]], ['BusInfinite', [3]]]);
  expect(groups('class', 'Va')).toEqual([['Bus', [1, 0]]]);
  expect(groupTable(groupsOf(of('Va'), 'all'))).toBe(groupTable(groupsOf(of('Vm'), 'all')));
  expect(groupTable(groupsOf(of('Va'), 'class'))).not.toBe(groupTable(groupsOf(of('Vm'), 'class')));
});
