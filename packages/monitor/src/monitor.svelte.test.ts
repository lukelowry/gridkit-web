import { targetKey } from 'formats';
import { Appearance, appearanceFields, createPreferences } from 'preferences';
import { rendererFields } from 'renderer';
import type { Recordable, RunSession } from 'run';
import type { RecordedFields } from 'solver';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { flushSync } from 'svelte';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import ieee39 from '../../../library/cases/IEEE39/IEEE39.case.json';
import { testRuns } from '../test/run.js';
import { Monitor } from './monitor.svelte.js';
import { monitorFields, type MonitorSettings } from './options.js';
import { usual } from './trace.js';

beforeAll(loadTestLatkit);
const bus: RecordedFields = [{ class: 'Bus', variables: ['Va', 'Vm'], ids: ['1', '2'] }];
const closing: (() => void)[] = [];
afterEach(() => { for (const close of closing.splice(0)) close(); });

function monitored({ source = ieee39 as unknown, fields = bus, site = {} as MonitorSettings, keys = usual, monitored = ['Va', 'Vm', 'busFrequency', 'frequencyDeviation'] } = {}) {
  const runs = testRuns(source, fields), { simulation } = runs;
  const preferences = createPreferences({ ...monitorFields, ...rendererFields, ...appearanceFields }, { getItem: () => null, setItem() {} }, () => ({ plot: site }));
  const appearance = new Appearance(preferences, { media: () => ({ current: false }),
    colors: tokens => Object.fromEntries(Object.keys(tokens).map(role => [role, '#101010'])) as typeof tokens });
  const monitor = new Monitor({ run: () => simulation.run ?? null, preferences, appearance, document: () => runs.document, monitored: () => new Map([[targetKey({ collection: 'buses' }), new Set(monitored)]]),
    palettes: () => ({ sequential: 'viridis', diverging: 'balance', dark: false, background: '#ffffff', contrast: 0 }) }, keys);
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
  expect([monitor.run, monitor.plot, monitor.trace.y!.key, monitor.pending]).toEqual([next.run, null, old.y!.key, true]);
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

it('takes a choice of what is monitored before a run records it, and draws nothing in its place', async () => {
  const { monitor, start } = monitored({ monitored: ['Va', 'Vm', 'Vr', 'busFrequency'] }), output = (name: string): Recordable => monitor.outputs.find(each => each.output === name && each.scope === 'Bus')!;
  expect([monitor.trace.y, monitor.wanted]).toEqual([output('Vm'), []]);
  // Nothing is there but what is monitored, and none of it waits for another run while there is none.
  expect(monitor.outputs.map(({ output }) => output)).toEqual(['Va', 'Vm', 'Vr', 'busFrequency']);
  expect(monitor.outputs.some(each => monitor.later(each))).toBe(false);
  monitor.select({ x: output('busFrequency') });
  monitor.select({ color: output('Vr') });
  expect(monitor.wanted.map(({ output }) => output)).toEqual(['Vm', 'Vr', 'Va']);

  // Its lines draw without the color this run did not record.
  await start(0, 1);
  await settled(monitor);
  expect([monitor.plot!.color, monitor.later(output('Vr')), monitor.later(output('Vm'))]).toEqual([null, true, false]);
  expect(monitor.trace.color).toBe(output('Vr'));
  monitor.select({ y: output('Vr') });
  flushSync();
  expect([monitor.plot, monitor.pending, monitor.trace.y]).toEqual([null, false, output('Vr')]);
  monitor.select({ y: output('Vm') });
  await settled(monitor);
  expect(monitor.plot!.y).toBe(output('Vm'));

  // It opens again with the choices it is given.
  const { monitor: next } = monitored({ keys: monitor.keys });
  expect(next.trace).toMatchObject({ y: { output: 'Vm' }, x: { output: 'busFrequency' } });
});

it('plots what the run shown recorded though it is no longer monitored, and nothing while nothing is', async () => {
  const { monitor, named, start } = monitored({ monitored: [] });
  expect([monitor.outputs, monitor.trace.y]).toEqual([[], null]);
  await start(0, 1);
  await settled(monitor);
  expect(monitor.outputs.map(({ output }) => output)).toEqual(['Va', 'Vm', 'busFrequency', 'frequencyDeviation']);
  expect(monitor.plot!.y).toBe(named('Vm'));
});

it('edits its colors as a mapping, whose values stay the same while they would answer the same', async () => {
  const { monitor, named, start, preferences } = monitored(), life = new AbortController();
  expect([monitor.coloring.mapping.kind, monitor.coloring.row.reads]).toEqual(['series', []]);
  const { run } = await start(0, 1);
  await settled(monitor);
  await at(run, 1);
  const { values } = monitor.coloring.row;
  expect(await values.extent({ field: 'time', magnitude: false, domain: 'all' }, life.signal)).toEqual([0, 10]);
  monitor.configure({ colorBy: 'time' });
  expect([monitor.coloring.mapping.kind, monitor.coloring.row.unit]).toEqual(['colormap', 's']);
  expect(monitor.coloring.row.values).toBe(values);
  monitor.select({ color: named('Va') });
  expect(monitor.coloring.row).toMatchObject({ reads: [{ output: named('Va').key, basis: 'value' }] });
  expect(monitor.coloring.row.values).not.toBe(values);
  expect(await monitor.coloring.row.values.extent({ field: 'mon.Va', magnitude: false, domain: 'all' }, life.signal)).toEqual([1, 3]);
  const { mapping } = monitor.coloring;
  if (mapping.kind !== 'colormap') throw new Error('An output colors by a colormap.');
  const curve = { domain: 'fixed', interpolation: 'linear', anchors: [[0, 0], [4, 1]] } as const;
  monitor.coloring.row.set({ ...mapping, palette: 'magma', curve });
  expect(monitor.coloring.mapping).toMatchObject({ palette: 'magma', curve });
  expect(preferences.own.plot).toEqual({ colorBy: 'time', colors: { ['value:' + named('Va').key]: { colormap: 'magma', curve } } });
  expect(() => monitor.coloring.row.set({ ...mapping, curve: { ...curve, anchors: [[0, 0], [4, 2]] } })).toThrow('between 0 and 1');
});
