import type { MappingRow } from 'mapping';
import { Appearance, appearanceFields, createPreferences } from 'preferences';
import { rendererFields } from 'renderer';
import type { RunSession } from 'run';
import type { RecordedFields } from 'solver';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { flushSync } from 'svelte';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import ieee39 from '../../../library/cases/IEEE39/IEEE39.case.json';
import { testRuns } from '../test/run.js';
import { Monitor } from './monitor.svelte.js';
import { monitorFields, type MonitorSettings } from './options.js';

beforeAll(loadTestLatkit);
const bus: RecordedFields = [{ class: 'Bus', variables: ['Va', 'Vm'], ids: ['1', '2'] }];
const closing: (() => void)[] = [];
afterEach(() => { for (const close of closing.splice(0)) close(); });

function monitored({ source = ieee39 as unknown, fields = bus, site = {} as MonitorSettings } = {}) {
  const runs = testRuns(source, fields), { simulation } = runs;
  const preferences = createPreferences({ ...monitorFields, ...rendererFields, ...appearanceFields }, { getItem: () => null, setItem() {} }, () => ({ plot: site }));
  const appearance = new Appearance(preferences, { media: () => ({ current: false }),
    colors: tokens => Object.fromEntries(Object.keys(tokens).map(role => [role, '#101010'])) as typeof tokens });
  const monitor = new Monitor({ run: () => simulation.run ?? null, preferences, appearance, palettes: () => ({ sequential: 'viridis', diverging: 'balance' }),
    planned: () => [{ scope: 'Bus', outputs: ['Vm'] }] });
  closing.push(() => { monitor.close(); simulation.close(); });
  return { ...runs, monitor, preferences, named: (output: string) => monitor.quantities.find(quantity => quantity.output === output)! };
}
/** Waits for what is asked of it to be drawn. */
const settled = (monitor: Monitor) => vi.waitFor(() => { flushSync(); expect([monitor.pending, !!monitor.plot]).toEqual([false, true]); });
const at = (run: RunSession, time: number) => vi.waitFor(() => { flushSync(); expect(run.clock.time).toBe(time); });

it('goes on drawing what it holds until the recording holds the next', async () => {
  const { monitor, named, start } = monitored();
  expect([monitor.run, monitor.plot, monitor.pending, monitor.camera]).toEqual([null, null, false, undefined]);
  const { run, record } = await start(0, 1);
  await settled(monitor);
  await at(run, 1);
  const { plot, camera } = monitor;
  expect([plot!.y, camera, run.recording.sources.length]).toEqual([named('Vm'), { x: [0, 10], y: null }, 2]);
  monitor.select({ y: named('Va') });
  flushSync();
  expect([monitor.trace.y, monitor.plot, monitor.pending]).toEqual([named('Va'), plot, true]);
  await settled(monitor);
  expect(monitor.plot!.y).toBe(named('Va'));
  // Rows recorded command nothing.
  const { camera: next } = monitor;
  record(2, 3);
  await at(run, 3);
  expect(monitor.camera).toBe(next);
  // Time waits for the plot while it is on screen.
  monitor.shown = false;
  flushSync();
  expect(run.recording.shown).toEqual([]);
});

it('measures from a reference, and draws a plain value as it is while the reference moves', async () => {
  const { monitor, named, start } = monitored(), { run } = await start(0, 1, 2);
  await settled(monitor);
  const { plot } = monitor;
  run.recording.reference = 1;
  flushSync();
  expect([monitor.plot, monitor.pending]).toEqual([plot, false]);
  monitor.select({ basis: 'percent' });
  await settled(monitor);
  expect([monitor.plot!.basis, monitor.display.canFillToZero]).toEqual(['percent', false]);
  const { camera } = monitor;
  run.recording.reference = 2;
  flushSync();
  expect(monitor.pending).toBe(true);
  await settled(monitor);
  expect(monitor.camera).toEqual(camera);
  monitor.select({ y: named('Va') });
  expect(monitor.trace.basis).toBe('change');
});

it('draws a quantity against another colored by a third, whose value a hover reads in full precision', async () => {
  const { monitor, named, start, document } = monitored(), { run } = await start(0, 1);
  await settled(monitor);
  monitor.select({ x: named('Va') });
  monitor.select({ color: named('busFrequency') });
  await settled(monitor);
  expect(monitor.plot).toMatchObject({ x: named('Va'), y: named('Vm'), color: named('busFrequency'), band: null });
  expect(monitor.camera).toEqual({ x: null, y: null });
  const ref = { collection: 'buses', id: document.ids('buses')[1]! } as const;
  expect(await run.recording.valueAt(named('Vm'), ref, 1, new AbortController().signal)).toBe(5);
  monitor.viewport({ x: [-1, 1], y: null });
  expect(monitor.opening.x).toEqual([-1, 1]);
  monitor.fit();
  expect([monitor.camera, monitor.opening]).toEqual([{ x: null, y: null }, { x: null, y: null }]);
});

it('draws another style at once, over the site’s until reset', async () => {
  const { monitor, start } = monitored({ site: { width: 2 } });
  await start(0, 1);
  await settled(monitor);
  const { plot, camera } = monitor;
  expect(monitor.reset).toBeNull();
  monitor.configure({ fillToZero: true });
  flushSync();
  expect([monitor.plot, monitor.camera, monitor.pending]).toEqual([plot, camera, false]);
  expect(monitor.scene().marks).toMatchObject([{ width: 2, fill: -0 }]);
  monitor.limit('y', [0, 2]);
  flushSync();
  expect([monitor.limits('y'), monitor.camera!.y]).toEqual([[0, 2], [0, 2]]);
  // Limits stay with the quantity as it is measured.
  monitor.select({ basis: 'change' });
  expect(monitor.limits('y')).toBeNull();
  monitor.reset!();
  expect(monitor.options).toMatchObject({ width: 2, fillToZero: false });
  expect(monitor.reset).toBeNull();
});

it('draws a grouped overview that follows playback, and lines again for a color', async () => {
  const { monitor, named, start } = monitored({ site: { follow: 'trail', windowSeconds: 5 } }), { run } = await start(0, 1);
  await settled(monitor);
  monitor.configure({ display: 'range', groupBy: 'class' });
  flushSync();
  expect([monitor.pending, monitor.plot!.band]).toEqual([true, null]);
  await settled(monitor);
  expect(monitor.plot!.band!.groups.map(({ label, columns }) => [label, [...columns]])).toEqual([['Bus', [2, 3]]]);
  expect(monitor.camera).toMatchObject({ x: [run.clock.time - 5, run.clock.time], follow: 'trail' });
  const { plot } = monitor;
  monitor.configure({ width: 4 });
  flushSync();
  expect(monitor.plot).toBe(plot);
  monitor.select({ color: named('Va') });
  await settled(monitor);
  expect([monitor.plot!.band, monitor.display.canGroup]).toEqual([null, false]);
  monitor.select({ color: null });
  await settled(monitor);
  expect(monitor.plot!.band).not.toBeNull();
});

it('draws many series by their range unless told otherwise, one band for both frequencies', async () => {
  const buses = Array.from({ length: 1025 }, (_, i) => ({ ...ieee39.buses[0]!, number: i + 1 }));
  const { monitor, named, start } = monitored({ source: { ...ieee39, buses, devices: [], signals: [] }, fields: [{ class: 'Bus', variables: ['Va', 'Vm'], ids: buses.map(({ number }) => String(number)) }] });
  await start(0, 1);
  await settled(monitor);
  expect(monitor.plot!.band!.groups[0]!.columns).toHaveLength(1025);
  monitor.select({ y: named('frequencyDeviation') });
  await settled(monitor);
  monitor.select({ y: named('busFrequency') });
  flushSync();
  expect([monitor.pending, monitor.plot!.y]).toEqual([false, named('busFrequency')]);
  monitor.configure({ display: 'lines' });
  await settled(monitor);
  expect([monitor.plot!.band, monitor.plot!.y!.count]).toEqual([null, 1025]);
});

it('keeps its trace by name from run to run', async () => {
  const { monitor, named, start } = monitored(), first = await start(0, 1);
  await settled(monitor);
  monitor.select({ y: named('Va'), x: named('Vm') });
  monitor.select({ color: named('busFrequency') });
  await settled(monitor);
  const old = monitor.trace;
  first.engine.hear({ kind: 'end' });
  await vi.waitFor(() => expect(first.run.busy).toBe(false));
  expect(monitor.pending).toBe(false);
  const next = await start();
  flushSync();
  expect([monitor.run, monitor.plot, monitor.trace.y, monitor.pending]).toEqual([next.run, null, null, true]);
  next.record(0, 1);
  await settled(monitor);
  expect([monitor.plot!.y!.key, monitor.plot!.x!.key, monitor.plot!.color!.key]).toEqual([old.y!.key, old.x!.key, old.color!.key]);
  expect(monitor.plot!.y).not.toBe(old.y);
  expect(monitor.run).not.toBe(first.run);
});

it('opens again a recording that failed', async () => {
  const { monitor, start } = monitored(), { run } = await start(0, 1);
  await settled(monitor);
  run.recording.error = 'Disk full.';
  run.recording.retry();
  flushSync();
  expect(monitor.plot).toBeNull();
  await settled(monitor);
  expect(run.recording.error).toBe('');
});

it('offers its axis and colors as mappings, whose values stay the same while they would answer the same', async () => {
  const { monitor, named, start, preferences } = monitored(), life = new AbortController();
  const rows = () => monitor.mappings.rows as [MappingRow, MappingRow], items = (row: MappingRow) => row.choices().flatMap(({ items }) => items);
  // Before a run, what it is to record is named and cannot be chosen.
  expect(rows().map(({ key, label, mapping, remove }) => [key, label, mapping!.kind, remove])).toEqual([['monitor/x', 'Monitor X', 'scale', null], ['monitor/color', 'Monitor color', 'series', null]]);
  expect(rows()[0].choices()).toEqual([{ label: 'Plot', items: [{ id: 'time', label: 'Time' }] },
    { label: 'Bus', items: [{ id: 'Bus/Vm', label: 'Vm', disabled: true, description: 'Available after recording this signal' }] }]);
  const { run } = await start(0, 1);
  await settled(monitor);
  await at(run, 1);
  expect(rows()[1].choices().map(({ label, items }) => [label, items.map(({ label }) => label)])).toEqual([['Plot', ['Series', 'X', 'Y', 'Time']],
    ['Monitor', ['Va', 'Vm']], ['Derived', ['Bus frequency (Hz)', 'Frequency deviation (Hz)']]]);
  expect(items(rows()[0]).some(({ disabled }) => disabled)).toBe(false);

  const { values } = rows()[1];
  expect(await values.extent({ field: 'time', magnitude: false, domain: 'all' }, life.signal)).toEqual([0, 10]);
  rows()[1].choose('time');
  expect([monitor.options.colorBy, rows()[1].mapping!.kind, rows()[1].unit]).toEqual(['time', 'colormap', 's']);
  expect(rows()[1].values).toBe(values);
  rows()[1].choose(named('Va').key);
  expect([monitor.trace.color, rows()[1].reads]).toEqual([named('Va'), [{ output: named('Va').key, basis: 'value' }]]);
  expect(rows()[1].values).not.toBe(values);
  expect(await rows()[1].values.extent({ field: 'mon.Va', magnitude: false, domain: 'all' }, life.signal)).toEqual([1, 3]);
  const mapping = rows()[1].mapping!;
  if (mapping.kind !== 'colormap') throw new Error('A quantity colors by a colormap.');
  const curve = { domain: 'fixed', interpolation: 'linear', anchors: [[0, 0], [4, 1]] } as const;
  rows()[1].set({ ...mapping, palette: 'magma', curve });
  expect(rows()[1].mapping).toMatchObject({ palette: 'magma', curve });
  expect(preferences.own.plot).toEqual({ colorBy: 'time', colors: { ['value:' + named('Va').key]: { colormap: 'magma', curve } } });
  expect(() => rows()[1].set({ ...mapping, curve: { ...curve, anchors: [[0, 0], [4, 2]] } })).toThrow('between 0 and 1');
  rows()[1].remove!();
  expect([monitor.trace.color, monitor.options.colorBy, rows()[1].remove]).toEqual([null, 'series', null]);

  rows()[0].choose(named('Va').key);
  expect([monitor.trace.x, rows()[0].reads[0]!.output]).toEqual([named('Va'), named('Va').key]);
  rows()[0].set({ kind: 'scale', field: 'mon.Va', magnitude: false, curve });
  expect(monitor.limits('x')).toEqual([0, 4]);
  rows()[0].remove!();
  expect([monitor.trace.x, monitor.limits('x')]).toEqual([null, null]);
});
