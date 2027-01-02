import type { WantedOutput } from 'formats';
import fixture from 'formats/test/small.case.json';
import { expect, it, vi } from 'vitest';
import { markOf, openState, outputsOf, palettes, testNetwork, withDc } from '../test/network.js';

const partition = { name: 'Network', partitions: [{ name: 'East', internal: [1] }, { name: 'West', internal: [2] }] };
const runOf = (outputs: Parameters<typeof outputsOf>[0]) => ({
  outputsByTarget: outputsOf(outputs),
  extent: vi.fn(async () => [0, 1] as const), watch: vi.fn(),
});

it('lists what each property of a mark is mapped by, and what it could be', async () => {
  const { network, row } = await testNetwork();
  expect(network.groups.map(({ id, name, rows }) => [id, name, rows.length])).toEqual([['buses', 'Bus', 6], ['branches', 'Branch', 7]]);
  // Voltage has no values until a run records it, so a bus is colored by what the case says.
  expect(row('buses/color')).toMatchObject({ label: 'Bus color', name: 'Color', mapping: { kind: 'colormap', field: 'params.kv', palette: 'voltage' }, unit: 'kV', remove: expect.any(Function) });
  expect(row('buses/radius')).toMatchObject({ label: 'Bus radius', mapping: null, reads: [], remove: null });
  const names = (key: string) => row(key).choices().flatMap(({ items }) => items.map(({ id }) => id));
  expect(names('buses/label.text')).toEqual(expect.arrayContaining(['number', 'name', 'params.kv', 'mon.Vm']));
  expect(names('buses/label.text')).not.toContain('placement.geographic.latitude');
  // A case without branches offers nothing of them.
  expect((await testNetwork({ source: { ...fixture, devices: [] } })).network.groups.map(({ id }) => id)).toEqual(['buses']);
});

it('maps a property, puts back what it inherits, and turns that off too', async () => {
  const { network, row } = await testNetwork(), resets = () => network.groups.map(({ reset }) => !!reset);
  expect(resets()).toEqual([false, false]);
  row('buses/radius').choose('params.kv');
  expect(resets()).toEqual([true, false]);
  expect(row('buses/radius')).toMatchObject({ mapping: { kind: 'scale', field: 'params.kv', curve: { anchors: [[0, 3], [1, 12]] } }, reads: [{ output: 'params.kv', basis: 'value' }] });
  row('buses/radius').remove!();
  expect(row('buses/radius').mapping).toBeNull();
  expect(resets()).toEqual([false, false]);
  row('buses/color').remove!();
  expect(row('buses/color').mapping).toBeNull();
  expect(network.draw({ recorded: null }).scene.marks!.find(({ name }) => name === 'buses')).not.toHaveProperty('color');
  // Chosen again, what it inherits is nothing of its own.
  row('buses/color').choose('params.kv');
  expect(resets()).toEqual([false, false]);
  row('buses/color').choose('number');
  const { mapping } = row('buses/color');
  expect(() => row('buses/color').set({ ...mapping, curve: { interpolation: 'linear', domain: 'fixed', anchors: [[0, 0], [1, 2]] } } as never)).toThrow('between 0 and 1');
  expect(row('buses/color').mapping).toBe(mapping);
  row('branches/width').choose('mon.p1');
  network.groups[0]!.reset!();
  expect(row('buses/color').mapping).toMatchObject({ field: 'params.kv' });
  // Each mark resets on its own.
  expect(row('branches/width').mapping).toMatchObject({ field: 'mon.p1' });
  expect(resets()).toEqual([false, true]);
});

it('says what draws in each color setting and each mark, set or not', async () => {
  const { network, row, preferences } = await testNetwork(), { light, dark } = palettes;
  expect(network.colors).toMatchObject({ networkBackground: light.background, networkLandColor: light.surface, networkMapColor: light.line,
    networkTextColor: light.text, networkGridColor: light.grid, networkOceanColor: light.water, flowColor: light.background,
    hoverColor: light.hover, selectionColor: light.selected });
  const switched = () => JSON.stringify(markOf(network.draw({ recorded: [], switching: true }), 'branches')!.color);
  expect(switched()).toContain(network.colors.outOfServiceColor);
  // A branch draws in its buses' colors until it has its own.
  expect(network.colors.buses).toMatch(/^linear-gradient\(.*#860f27/);
  expect(network.colors.branches).toBe(network.colors.buses);
  row('branches/color').choose('params.R');
  expect(network.colors.branches).not.toBe(network.colors.buses);
  row('buses/color').remove!();
  expect(network.colors.buses).toBe(light.vertex);
  preferences.set({ theme: 'dark', networkBackground: '#102030', outOfServiceColor: '#ff0000' });
  expect(network.colors).toMatchObject({ networkBackground: '#102030', networkLandColor: dark.surface, flowColor: '#102030', outOfServiceColor: '#ff0000' });
});

it('offers of a run only what is monitored, or what the run shown recorded', async () => {
  type Row = Awaited<ReturnType<typeof testNetwork>>['row'];
  const offered = (row: Row, key: string) => row(key).choices().flatMap(({ items }) => items).filter(({ id }) => /^(mon|derived)\./.test(id)).map(({ id, later }) => id + (later ? ' later' : ''));
  const before = await testNetwork({ monitored: { buses: ['Vm', 'Va', 'busFrequency'] } });
  expect(offered(before.row, 'buses/radius')).toEqual(['mon.Vm', 'mon.Va', 'derived.busFrequency']);
  expect(offered(before.row, 'branches/width')).toEqual([]);
  // The run shown holds Vr, which the next will not record, and lacks Vm, which it will.
  const after = await testNetwork({ monitored: { buses: ['Vm'] }, run: runOf({ buses: ['Vr'] }) });
  expect(offered(after.row, 'buses/radius')).toEqual(['mon.Vr', 'mon.Vm later']);
  expect(after.row('buses/color')).toMatchObject({ mapping: { field: 'params.kv' }, nextRun: [] });
  // One that has yet to record a row is taken to record what is monitored.
  const starting = await testNetwork({ monitored: { buses: ['Vm'] }, run: runOf({}) });
  expect(offered(starting.row, 'buses/radius')).toEqual(['mon.Vm']);
  expect(starting.row('buses/color')).toMatchObject({ mapping: { field: 'mon.Vm' }, nextRun: [] });
});

it('keeps a mapping of what no run records yet, and asks the next to record it', async () => {
  const { network, row } = await testNetwork(), outputs = (wanted: readonly WantedOutput[]) => wanted.map(({ output }) => output);
  row('branches/width').choose('mon.p1');
  row('buses/bearing').choose('derived.busFrequency');
  // The voltage its buses are colored by otherwise is no mapping of its user's.
  expect(outputs(network.wanted)).toEqual(['Va', 'p1']);
  expect(network.sampled.map(({ field }) => field)).toEqual(['Vm', 'busFrequency', 'p1']);
  expect(row('branches/width')).toMatchObject({ mapping: { field: 'mon.p1' }, extents: { all: 'Whole simulation', shown: 'Each time step' } });
  expect(network.draw({ recorded: null }).scene.marks!.find(({ name }) => name === 'branches')).toMatchObject({ width: { atMost: 1.5 } });
});

it('reads the extent of a signal where it is: in the run shown, or in the case', async () => {
  const { signal } = new AbortController(), run = runOf({ buses: ['Vm'] }), { row } = await testNetwork({ run });
  const { values, mapping } = row('buses/color');
  expect(mapping).toMatchObject({ field: 'mon.Vm' });
  expect(await values.extent({ field: 'mon.Vm', magnitude: false, domain: 'all' }, signal)).toEqual([0, 1]);
  expect(await values.extent({ field: 'params.kv', magnitude: false, domain: 'shown' }, signal)).toEqual([230, 230]);
  const update = vi.fn();
  values.watch({ field: 'params.kv', magnitude: false, domain: 'shown' }, signal, update, () => {});
  await vi.waitFor(() => expect(update).toHaveBeenCalledWith([230, 230]));
  expect(await values.examples('name', signal)).toEqual(['North', 'South']);
  // The panel reads again only for another case, state or run.
  row('buses/radius').choose('params.kv');
  expect(row('buses/radius').values).toBe(values);
  const alone = await testNetwork();
  expect(await alone.row('buses/color').values.extent({ field: 'mon.Vm', magnitude: false, domain: 'all' }, signal)).toBeNull();
});

it('reads and records what branches are mapped by of every class that joins two buses', async () => {
  const { signal } = new AbortController(), run = runOf({ branches: ['p1'] });
  const { network, row } = await testNetwork({ source: { ...withDc, devices: [...withDc.devices, { ...withDc.devices[1]!, id: 'series', class: 'Scmov', params: { R: 0.5 } }] }, run });
  row('branches/color').choose('mon.p1');
  row('branches/width').choose('params.R');
  expect(network.wanted).toEqual(['Vhvdc1', 'Branch', 'Scmov'].map(kind => ({ collection: 'devices', class: kind, output: 'p1' })));
  expect(network.sampled).toContainEqual({ table: 'branches', field: 'p1' });
  const { values } = row('branches/color');
  await values.extent({ field: 'mon.p1', magnitude: false, domain: 'all' }, signal);
  expect(run.extent).toHaveBeenCalledWith('branches', expect.objectContaining({ field: 'mon.p1' }), signal);
  // The limits shown are of all that is drawn, whatever a class leaves out.
  expect(await values.extent({ field: 'params.R', magnitude: false, domain: 'shown' }, signal)).toEqual([0.01, 0.5]);
});

it('offers the class of each element where a mark has several, and the devices at a bus', async () => {
  type Row = Awaited<ReturnType<typeof testNetwork>>['row'];
  const offered = (row: Row, key: string) => row(key).choices().flatMap(({ label, items }) => items.map(item => `${label} ${item.label}`)).filter(name => /^(Class|Devices) |class$/.test(name));
  const alone = await testNetwork(), mixed = await testNetwork({ source: { ...withDc, buses: withDc.buses.map((bus, i) => i ? { ...bus, class: 'BusInfinite' } : bus) } });
  expect([offered(alone.row, 'branches/color'), offered(alone.row, 'branches/dash'), offered(alone.row, 'buses/visible')]).toEqual([[], [], ['Devices Branch']]);
  expect([offered(mixed.row, 'branches/color'), offered(mixed.row, 'branches/dash')]).toEqual([['Case class'], ['Class Branch', 'Class Vhvdc1']]);
  expect(offered(mixed.row, 'buses/visible')).toEqual(['Class Bus', 'Class BusInfinite', 'Devices Branch', 'Devices Vhvdc1']);
});

it('drops what reads a partition as it is put away, and nothing else', async () => {
  const { network, row, read, opened } = await testNetwork({ partition });
  expect(network.membership(opened.document.ids('buses')[0]!)).toBe('Internal, East');
  row('buses/visible').choose('partition.member.0');
  row('buses/radius').choose('params.kv');
  expect(row('branches/visible').mapping).toEqual({ kind: 'field', field: 'partition.member.0' });
  network.clearPartition();
  expect(row('buses/visible').mapping).toBeNull();
  expect(row('buses/radius').mapping).toMatchObject({ field: 'params.kv' });
  expect(read.partition).not.toBeNull();
});

it('draws by the map its settings choose, only on the earth', async () => {
  const { network, preferences } = await testNetwork();
  expect(network.map?.label).toBe('States and provinces');
  preferences.set({ geography: 'none' });
  expect(network.map).toBeUndefined();
  preferences.set({ geography: 'water' });
  expect(network.map?.label).toBe('Rivers and lakes');
  preferences.set({ coordinates: 'plane' });
  expect(network.map).toBeUndefined();
});

it('offers the signals of a state', async () => {
  const { opened, row } = await testNetwork({ state: { buses: { 1: { Vr: 1 } } } });
  expect(row('buses/radius').choices().flatMap(({ items }) => items.map(({ id }) => id))).toContain('state.Vr');
  const { fields } = await openState(opened, { buses: { 1: { Vi: 1 } } });
  expect(fields({ collection: 'buses' }).some(({ id }) => id === 'state.Vi')).toBe(true);
});
