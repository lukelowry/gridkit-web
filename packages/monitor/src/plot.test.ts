import { elementLabel, recordingName } from 'case';
import fixture from 'formats/test/small.case.json';
import type { Hit, Row, Sample } from 'latkit';
import { stepOutputs, stepsName, stepsTable, type Quantity } from 'run';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { beforeAll, expect, it } from 'vitest';
import { testRuns } from '../test/run.js';
import { colorRead, describe, elementAt, elementOf, groupAt, readingOf, readoutOf, rowOf, stepped, titlesOf, type ElementPlot, type StepPlot } from './plot.js';

let buses: ElementPlot, branches: ElementPlot, real: Quantity, ids: { bus: string; other: string; line: string };
beforeAll(async () => {
  await loadTestLatkit();
  const { simulation, document, start } = testRuns(fixture, [{ class: 'Branch', variables: ['p1'], ids: ['line-1'] },
    { class: 'Bus', variables: ['Vm'], ids: ['1'] }, { class: 'Bus', variables: ['Vr'], ids: ['2'] }]);
  const { quantities } = (await start(0)).run, named = (name: string) => quantities.find(({ output }) => output === name)!;
  const plot = (y: Quantity): ElementPlot => ({ x: null, y, color: null, basis: 'value', band: null, baseHz: 60, timeline: [0, 1] });
  buses = plot(named('Vm')); branches = plot(named('p1')); real = named('Vr');
  const [bus, other] = document.ids('buses') as [string, string];
  ids = { bus, other, line: document.ids('devices')[0]! };
  simulation.close();
});
const row = (table: string, id: string): Row => ({ data: recordingName, table, id });
const hit = (row: Row, sample?: Partial<Sample>, mark?: string): Hit => ({ row, point: [0, 0], position: [0, 0, 0], distance: 0,
  ...mark && { mark }, ...sample && { sample: { frame: 42, frames: 1, at: 1.2, value: .72, ...sample } } });

it('maps the rows a plot draws to the buses and devices recorded, and no others', () => {
  const bus = { collection: 'buses', id: ids.bus } as const, other = { collection: 'buses', id: ids.other } as const, line = { collection: 'devices', id: ids.line } as const;
  expect([elementOf(buses, line), elementOf(branches, bus)]).toEqual([undefined, undefined]);
  // The table holds every bus recorded, and the plot draws those of its quantity.
  expect(buses.y!.table).toBe(real.table);
  expect(elementOf(buses, other)).toBeUndefined();
  expect([rowOf(buses, bus), rowOf(branches, line)]).toEqual([row('Bus', ids.bus), row('Branch', ids.line)]);
  expect(elementLabel(elementAt(branches, row('Branch', ids.line))!)).toBe('Branch line-1');
  expect(elementAt(buses, { ...row('Bus', ids.bus), data: 'case' })).toBeUndefined();
  expect(elementAt(buses, row('Other', ids.bus))).toBeUndefined();
  expect([rowOf(buses, { collection: 'buses', id: 'missing' }), rowOf(buses, null)]).toEqual([null, null]);
});

it('reads the sample under the pointer, and names an element hovered elsewhere', () => {
  const bus = { collection: 'buses', id: ids.bus } as const, on = row('Bus', ids.bus);
  expect(readoutOf(buses, bus, hit(on, {}))).toEqual({ label: 'Bus 1', values: ['0.72 p.u.'], at: '1.200 s', row: 42 });
  expect(readoutOf(buses, bus, null)).toEqual({ label: 'Bus 1', values: [], at: '', row: undefined });
  expect(readoutOf(buses, null, null)).toBeNull();
  // An extreme over several frames shows its span, and no one row's color.
  expect(readoutOf(buses, bus, hit(on, { frames: 64 }))).toMatchObject({ at: '1.200 s (64 frames)', row: undefined });
  expect(readoutOf(buses, bus, hit(on, { frame: '9007199254740993' }))!.row).toBeUndefined();
  const across: ElementPlot = { ...buses, x: buses.y, basis: 'percent' };
  expect(readoutOf(across, bus, hit(on, { across: 1.5 }))!.values).toEqual(['Vm 1.5 p.u.', 'Vm 0.72 %']);
});

it('reads a group’s bound or mean', () => {
  const group = { id: '["all","Bus"]', label: 'Bus', columns: Int32Array.of(0) };
  const band: ElementPlot = { ...buses, band: { table: 'groups', groups: [group], fields: { least: 'l', greatest: 'g', mean: 'm' } } }, on = row('groups', group.id);
  expect(groupAt(band, on)).toBe(group);
  expect(['mean', 'least', 'greatest'].map(mark => readoutOf(band, null, hit(on, {}, mark))!.label)).toEqual(['Bus (mean)', 'Bus (minimum)', 'Bus (maximum)']);
  // An element has no line of its own there.
  expect(rowOf(band, { collection: 'buses', id: ids.bus })).toBeNull();
});

it('says what it draws, and which color no axis reads', () => {
  expect(describe(null)).toBe('Simulation plot');
  expect(describe(buses)).toBe(`${buses.y!.label} plot (p.u.), time in seconds`);
  expect(describe({ ...buses, x: real })).toBe('Vm (p.u.) against Vr (p.u.)');
  expect(describe({ ...buses, x: buses.y, y: null })).toBe('Time (s) against Vm (p.u.)');
  expect([colorRead(buses), colorRead({ ...buses, color: real }), colorRead({ ...buses, color: buses.y }), colorRead({ ...buses, x: real, color: real })])
    .toEqual([null, real, null, null]);
  expect(colorRead({ ...buses, color: buses.y, basis: 'change' })).toBe(buses.y);
  expect(readingOf(real, 1 / 3)).toBe('Vr 0.333333 p.u.');
});

it('titles each axis with what it shows, as it is measured', () => {
  expect(titlesOf(buses)).toEqual({ x: 'Time (s)', y: 'Bus Vm (p.u.)' });
  expect(titlesOf({ ...branches, x: branches.y, basis: 'percent' })).toEqual({ x: 'Branch p1 (p.u.)', y: 'Branch p1 (%)' });
  expect(titlesOf({ ...buses, x: buses.y, y: null })).toEqual({ x: 'Bus Vm (p.u.)', y: 'Time (s)' });
  // What the page derives is named whole.
  expect(titlesOf({ ...buses, y: { ...buses.y!, output: 'busFrequency', unit: 'Hz' } }).y).toBe('Bus frequency (Hz)');
});

it('reads a value of IDA\'s steps under the pointer, and draws no element of the case', () => {
  const steps: StepPlot = { x: null, y: stepOutputs[0]!, color: null, basis: 'value' }, on: Row = { data: stepsName, table: stepsTable, id: 'IDA' };
  expect([stepped(steps), stepped(buses)]).toEqual([true, false]);
  expect(describe(steps)).toBe('Step size plot (s), time in seconds');
  expect(readoutOf(steps, null, hit(on, { value: 0.00075, at: 1.0105 }))).toEqual({ label: 'Step', values: ['0.00075 s'], at: '1.010 s', row: undefined });
  // An element hovered elsewhere is no part of it, and neither is a row of the recording.
  expect([readoutOf(steps, { collection: 'buses', id: ids.bus }, null), readoutOf(steps, null, hit(row('Bus', ids.bus), {}))]).toEqual([null, null]);
});
