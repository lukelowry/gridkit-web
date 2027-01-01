import { recordingName, spreadOf } from 'case';
import fixture from 'formats/test/small.case.json';
import { field, type LatkitError } from 'latkit';
import { defaultMapping, linearCurve, type Mapping } from 'mapping';
import { contrast, rgbOf } from 'renderer';
import { expect, it } from 'vitest';
import { markOf, palettes, testMap, testNetwork, withDc, type Settings } from '../test/network.js';

const still = { recorded: null }, unplaced = { ...fixture, buses: fixture.buses.map(({ extension: _, ...bus }) => bus) };
const colormap = (palette: Extract<Mapping, { kind: 'colormap' }>['palette'], id: string): Mapping =>
  ({ kind: 'colormap', field: id, magnitude: false, palette, curve: linearCurve([0, 1], 'shown', null) });
const scale = (range: readonly [number, number], id: string): Mapping => ({ kind: 'scale', field: id, magnitude: false, curve: linearCurve(range, 'shown', null) });
const json = JSON.stringify;

it('draws buses over the branches between them, where the case places them', async () => {
  const { network } = await testNetwork(), drawing = network.draw(still), { scene } = drawing;
  expect(scene.marks!.map(({ name }) => name)).toEqual(['branches', 'buses']);
  expect(markOf(drawing, 'buses')).toMatchObject({ vertices: ['case', 'Bus'], position: ['$placement.geographic.longitude', '$placement.geographic.latitude'],
    color: { value: '$params.kv' }, label: null, marker: 'ellipse', pick: true, select: true });
  expect(markOf(drawing, 'branches')).toMatchObject({ edges: ['case', 'Branch'], ends: ['ports.bus1', 'ports.bus2'], dash: false });
  expect(markOf(drawing, 'branches')).not.toHaveProperty('color');
  expect(scene).toMatchObject({ space: { earth: { projection: 'mercator', grid: 'lines', atmosphere: false } }, layout: 'none', ease: 0.3,
    theme: { edge: { color: null, parallel: { converge: 'fan' } }, grid: { spacing: 24 }, focus: { dim: 1 }, contrast: 4.5 } });
  expect(drawing).toMatchObject({ space: 'mercator', tables: [['case', 'Branch'], ['case', 'Bus']], categories: [] });
  expect(drawing).not.toHaveProperty('camera');
  // A case without branches has only its buses, and one without buses nothing to frame.
  const alone = (await testNetwork({ source: { ...fixture, buses: [], devices: [] } })).network.draw(still);
  expect(alone.scene.marks!.map(({ name }) => name)).toEqual(['buses']);
  expect(alone.tables).toEqual([]);
});

it('draws every device that joins two buses as one mark, so a mapping gives them all one range', async () => {
  const { network, row } = await testNetwork({ source: withDc });
  row('branches/color').choose('mon.p1');
  const drawing = network.draw({ recorded: [{ table: 'branches', output: 'p1' }] });
  expect(drawing.scene.marks!.map(({ name }) => name)).toEqual(['branches', 'buses']);
  expect(drawing.tables).toEqual([['case', 'branches'], ['case', 'Bus']]);
  expect(markOf(drawing, 'branches')).toMatchObject({ edges: ['case', 'branches'], ends: ['ports.bus1', 'ports.bus2'] });
  expect(json(markOf(drawing, 'branches')!.color)).toContain(json([recordingName, 'branches']));
  expect(network.groups.map(({ id }) => id)).toEqual(['buses', 'branches']);
});

it('tells classes apart by what they are mapped to, without a legend', async () => {
  const { network, row } = await testNetwork({ source: withDc });
  row('branches/color').choose('class');
  row('branches/dash').choose('class.Vhvdc1');
  row('buses/visible').choose('devices.Vhvdc1');
  const drawing = network.draw(still), branches = markOf(drawing, 'branches')!;
  expect(branches).toMatchObject({ color: { value: '$class', colormap: { kind: 'categorical', values: ['Branch', 'Vhvdc1'] } },
    dash: { fallback: [{ is: ['$class', 'Vhvdc1'] }, false] } });
  expect(branches).not.toHaveProperty('legend');
  expect(drawing.categories).toEqual([{ title: 'Class', names: ['Branch', 'Vhvdc1'] }]);
  expect(drawing.reads.case.get('branches')).toEqual(new Set(['ports.bus1', 'ports.bus2', 'class']));
  expect(drawing.reads.case.get('buses')).toContain('devices.Vhvdc1');
});

it('takes its look and input from the settings, under a theme and controls the site sets', async () => {
  const scene = async (settings: Settings, site = {}) => (await testNetwork({ settings, site })).network.draw(still).scene;
  expect(await scene({ wheel: 'modifier', frameRate: '30', pickRadius: 15, networkAtmosphere: true, networkGrid: false, motion: 'reduce' })).toMatchObject({
    controls: { gestures: { wheel: 'pan', 'control+wheel': 'zoom', 'meta+wheel': 'zoom' }, fps: 30, pickRadius: 15, motion: 'reduced' },
    space: { earth: { atmosphere: true, grid: 'off' } }, ease: 0 });
  expect(await scene({}, { controls: { reach: 'fit', gestures: { primary: 'pan' } }, ease: 1, title: 'Texas', layout: 'layered' }))
    .toMatchObject({ controls: { reach: 'fit', gestures: { primary: 'pan', twist: 'turn' } }, ease: 1, title: 'Texas', layout: 'layered' });
  // Comets take the ground's color unless one is chosen, a ground of the site's own too.
  expect(await scene({})).toMatchObject({ theme: { flow: { color: palettes.light.background, spacing: 64, length: 24, width: 4 } } });
  expect(await scene({ networkBackground: '#102030' })).toMatchObject({ theme: { background: '#102030', flow: { color: '#102030' } } });
  expect(await scene({}, { theme: { background: '#203040' } })).toMatchObject({ theme: { background: '#203040', flow: { color: '#203040' } } });
  expect(await scene({ parallelBranches: 'overlap', flowColor: '#ff0000' })).toMatchObject({ theme: { edge: { parallel: null }, flow: { color: '#ff0000' } } });
  expect(await scene({ contrast: 'high', networkContrast: 1 })).toMatchObject({ theme: { contrast: 7, vertex: { radius: 7 }, edge: { width: 2.5 } } });
});

it('lets a camera go anywhere on the earth, and a wide way about a drawing', async () => {
  const { network, preferences } = await testNetwork();
  expect(network.draw(still).scene.controls).toMatchObject({ reach: 'space' });
  preferences.set({ coordinates: 'plane', planeY: 'down' });
  expect(network.draw(still)).toMatchObject({ space: 'plane', scene: { controls: { reach: { zoomOut: 4, pan: 4 } }, space: { plane: { y: 'down', grid: { lines: { step: 10 } } } },
    // Its buses have no place in the drawing, so latkit lays them out.
    layout: 'stress' } });
  expect(markOf(network.draw(still), 'buses')).toMatchObject({ position: ['$placement.network.x', '$placement.network.y'] });
  // Asking for the earth places no case on it that says nothing of where it is.
  const adrift = await testNetwork({ source: unplaced, settings: { coordinates: 'earth' } });
  expect(adrift.network.draw(still).space).toBe('plane');
});

it('sizes the network by how far apart it lies, and orders what overlaps by voltage', async () => {
  const { network, opened, row } = await testNetwork(), { spacing, extent, height } = spreadOf(opened.document, 'geographic');
  const kv = field('params.kv');
  expect(markOf(network.draw(still), 'buses')).toMatchObject({ radius: { units: spacing / 4, atLeast: 0.5, atMost: 5 }, priority: kv });
  expect(markOf(network.draw(still), 'branches')).toMatchObject({ width: { units: spacing * 3 / 40, atMost: 1.5 }, priority: kv.of('ports.bus1').max(kv.of('ports.bus2')) });
  expect(network.draw(still).scene).toMatchObject({ theme: { edge: { parallel: { gap: { units: spacing * 10 / 100 } } } } });
  expect(height).toBe(extent * 0.15);
  // A mapped size shrinks with them as the view zooms out, and an element without a value keeps its own.
  row('buses/radius').set(scale([3, 10], 'params.kv'));
  const own = { scale: [3, 10], value: '$params.kv' }, mapped = { fallback: [own, 5] };
  expect(json(markOf(network.draw(still), 'buses')!.radius)).toBe(json({ units: { mul: [mapped, spacing / 4 / 5] }, atLeast: { mul: [mapped, 0.1] }, atMost: mapped }));
  row('buses/elevation').set(scale([0, 2], 'params.kv'));
  expect(markOf(network.draw(still), 'buses')).toMatchObject({ elevation: { fallback: [{ mul: [{ scale: [0, 2] }, height] }, 0] } });
  // One bus alone has nothing to be sized by.
  const alone = await testNetwork({ source: { ...fixture, buses: [fixture.buses[0]], devices: [] } });
  expect(markOf(alone.network.draw(still), 'buses')).not.toHaveProperty('radius');
  // Where the theme draws no radius, a mapped one is in pixels.
  const flat = await testNetwork({ site: { theme: { vertex: { radius: 0 } } } });
  flat.row('buses/radius').set(scale([3, 10], 'params.kv'));
  expect(json(markOf(flat.network.draw(still), 'buses')!.radius)).toBe(json({ fallback: [own, 0] }));
});

it('draws a style under what the mark is mapped by', async () => {
  const { network, row } = await testNetwork({ settings: { styles: { buses: { marker: 'diamond' }, branches: { dash: true, blend: [0.2, 0.8],
    markers: [{ marker: 'rectangle', at: 0.5, size: 4 }, { marker: 'diamond' }] } } } });
  row('branches/markers.0.size').choose('params.R');
  row('branches/blend.1').choose('params.X');
  expect(markOf(network.draw(still), 'buses')).toMatchObject({ marker: 'diamond' });
  expect(markOf(network.draw(still), 'branches')).toMatchObject({ dash: true, blend: [0.2, { fallback: [{ value: '$params.X' }, 0.8] }],
    markers: [{ marker: 'rectangle', at: 0.5, size: { fallback: [{ scale: [2, 10], value: '$params.R' }, 4] } }, { marker: 'diamond' }] });
});

it('reads an output of a run once it is recorded, and what the case says until then', async () => {
  const { network } = await testNetwork(), color = (...outputs: string[]) => json(markOf(network.draw({ recorded: outputs.map(output => ({ table: 'Bus', output })) }), 'buses')!.color);
  expect(network.sampled).toEqual([{ table: 'Bus', field: 'Vm' }]);
  expect(network.wanted).toEqual([]);
  expect(color('Vm')).toContain(json({ field: 'Vm', from: [recordingName, 'Bus'] }));
  expect(color('Va')).toBe(json(markOf(network.draw(still), 'buses')!.color));
  expect(color('Va')).toContain('params.kv');
  // Nothing eases while results play.
  expect(network.draw({ recorded: [] }).scene.ease).toBe(0);
});

it('mutes a branch out of service in its own mark', async () => {
  const { network, row } = await testNetwork({ settings: { styles: { branches: { glow: { radius: 3 }, markers: [{ marker: 'rectangle', at: 0.5 }] } } } });
  row('branches/width').set(scale([1, 6], 'params.R'));
  const closed = markOf(network.draw({ recorded: [] }), 'branches')!, open = markOf(network.draw({ recorded: [], switching: true }), 'branches')!;
  expect(json(closed)).not.toContain('BranchState');
  expect(json(open.color)).toMatch(/BranchState.*,0\.7\)/);
  // In service it keeps blending its ends' colors.
  expect(json(open.color)).toContain('"otherwise":null');
  expect(json(open.glow)).toContain('BranchState');
  expect([open.markers, open.width, open.dash]).toEqual([closed.markers, closed.width, false]);
  const chosen = await testNetwork({ settings: { outOfServiceColor: '#ff0000' } });
  expect(json(markOf(chosen.network.draw({ recorded: [], switching: true }), 'branches')!.color)).toContain('"#ff0000"');
});

it('lights a glow only where a mapped change is large enough, unless the glow itself is mapped', async () => {
  const { network, row, preferences } = await testNetwork({ settings: { styles: { branches: { glow: { radius: 3 } } } } });
  /** Maps a property of the branches to how far their power has gone from where it was. */
  const follow = (path: string) => { const at = row('branches/' + path); at.set(defaultMapping(at.property, { id: 'mon.p1~change', kind: 'number' }, 'signed')); };
  for (const path of ['color', 'width', 'flow']) follow(path);
  const drawn = () => markOf(network.draw({ recorded: [{ table: 'Branch', output: 'p1' }] }), 'branches')!;
  for (const key of ['color', 'width', 'flow']) expect(json(drawn()[key])).not.toContain('"ge"');
  expect(json(drawn().glow)).toContain('"ge"');
  preferences.set({ leastChange: 0 });
  expect(drawn().glow).toEqual({ radius: 3 });
  preferences.set({ leastChange: 10 });
  follow('glow.opacity');
  expect(json(drawn().glow)).toContain('p1');
  expect(json(drawn().glow)).not.toContain('"ge"');
});

it('draws a shared palette as the settings have it', async () => {
  const { network, row } = await testNetwork({ settings: { divergingPalette: ['#000000', '#ffffff', '#000000'], sequentialPalette: 'magma' } });
  row('buses/color').set(colormap('diverging', 'params.kv'));
  row('branches/color').set(colormap('sequential', 'params.R'));
  expect(markOf(network.draw(still), 'buses')!.color).toEqual({ colormap: { kind: 'diverging', colors: ['#000000', '#ffffff', '#000000'] }, value: '$params.kv' });
  expect(markOf(network.draw(still), 'branches')!.color).toEqual({ colormap: 'magma', value: '$params.R' });
});

it('keeps voltages, missing values and open branches readable on every ground', async () => {
  const geography = testMap('map.pmtiles'), maps = { map: { url: 'map.pmtiles', label: 'Map', lines: ['coast'], land: 'land' } };
  for (const [theme, high] of [['light', false], ['dark', false], ['light', true]] as const) {
    const { network } = await testNetwork({ settings: { theme, contrast: high ? 'high' : 'system', geography: 'map' }, maps });
    const drawing = network.draw({ recorded: null, geography }), { background, surface, water } = palettes[theme];
    const { missing } = drawing.scene.theme as { missing: string }, { colormap } = markOf(drawing, 'buses')!.color as { colormap: { colors: (string | [number, string])[] } };
    for (const color of [missing, ...colormap.colors.map(color => Array.isArray(color) ? color[1] : color)]) for (const ground of [background!, surface!, water!])
      expect(contrast(rgbOf(color)!, rgbOf(ground)!), `${color} on ${ground}`).toBeGreaterThanOrEqual(high && color === missing ? 7 : 4.5);
  }
});

it('draws the map read under the case, its land filled over the ocean', async () => {
  const geography = testMap('map.pmtiles'), maps = { map: { url: 'map.pmtiles', label: 'Map', lines: ['coast'], land: 'land', water: 'lakes' } };
  const { network, preferences } = await testNetwork({ maps, settings: { geography: 'map', networkOceanColor: '#103050' } }), theme = { focus: { dim: 1 } };
  const drawing = network.draw({ recorded: null, geography });
  expect(drawing.scene.marks!.slice(0, 3)).toEqual([{ areas: geography.fills.table('land:polygons'), pick: false, theme },
    { areas: geography.fills.table('lakes:polygons'), pick: false, theme, color: '#103050' }, { lines: geography.lines.table('coast:lines'), width: 1, pick: false, theme }]);
  expect(drawing.scene.marks![3]).toMatchObject({ edges: ['case', 'Branch'] });
  expect(drawing.scene.theme).toMatchObject({ earth: { ground: '#103050' }, area: { color: palettes.light.surface } });
  preferences.set({ networkOcean: false });
  const lines = network.draw({ recorded: null, geography });
  expect(lines.scene.marks!.map(mark => Object.keys(mark)[0])).toEqual(['lines', 'name', 'name']);
  expect(lines.scene.theme).toMatchObject({ earth: { ground: palettes.light.surface } });
  // A map waits for its own archive, and a drawing on the plane has none.
  expect(network.draw({ recorded: null, geography: testMap('other.pmtiles') }).scene.marks).toHaveLength(2);
  preferences.set({ coordinates: 'plane' });
  expect(network.map).toBeUndefined();
  expect(network.draw({ recorded: null, geography }).scene.marks).toHaveLength(2);
});

it('draws a state where it says something, and the case where it leaves a bus out', async () => {
  const { network, row, read } = await testNetwork({ state: { buses: { 1: { Vr: 0.95 } } } });
  expect(network.usesState).toBe(false);
  row('buses/color').set(colormap('viridis', 'state.Vr'));
  expect(network.usesState).toBe(true);
  const drawing = network.draw(still);
  expect(markOf(drawing, 'buses')!.color).toMatchObject({ fallback: [{ colormap: 'viridis', value: { field: 'state.Vr', from: ['state', 'Bus'] } }, { value: '$params.kv' }] });
  expect(drawing.reads.state).toEqual({ of: read.state, columns: new Map([['buses', new Set(['state.Vr'])]]) });
});

it('reads only the columns drawn, of buses before the branches that refer to them', async () => {
  const { network, row } = await testNetwork();
  row('branches/width').choose('params.R');
  row('buses/label.text').choose('name');
  expect([...network.draw(still).reads.case]).toEqual([
    ['buses', new Set(['placement.geographic.longitude', 'placement.geographic.latitude', 'params.kv', 'name'])],
    ['branches', new Set(['ports.bus1', 'ports.bus2', 'params.R'])]].map(([mark, names]) => [mark, new Set([...names as Set<string>])]));
});

it('colors buses by their partition, and shows a branch where it shows both its buses', async () => {
  const partition = { name: 'Network', partitions: [{ name: 'East', internal: [1], external: [2] }, { name: 'West', external: [2] }] };
  const { network, row } = await testNetwork({ partition }), drawing = network.draw(still);
  expect(markOf(drawing, 'buses')).toMatchObject({ legend: { title: 'Partition' }, color: { value: { field: 'partition.name', from: ['partition', 'Bus'] },
    colormap: { kind: 'categorical', categories: ['East', 'West', 'External'] } } });
  expect(markOf(drawing, 'branches')).not.toHaveProperty('color');
  expect(drawing.categories).toEqual([{ title: 'Partition', names: ['East', 'West', 'External'] }]);
  expect(drawing.reads.partition.names).toEqual(new Set(['partition.name']));
  expect(drawing.reads.case.get('buses')).not.toContain('partition.name');
  row('buses/visible').choose('partition.member.1');
  row('buses/color').set(colormap('viridis', 'params.kv'));
  const west = field('partition.member.1').from(['partition', 'Bus']), chosen = network.draw(still);
  expect(markOf(chosen, 'branches')!.visible).toEqual(west.of('ports.bus1').and(west.of('ports.bus2')).toJSON());
  expect(chosen.categories).toEqual([]);
  expect(markOf(chosen, 'buses')).not.toHaveProperty('legend');
  row('branches/visible').remove!();
  expect(markOf(network.draw(still), 'branches')).not.toHaveProperty('visible');
});

it('names what latkit could not draw by the option it is in', async () => {
  const { network } = await testNetwork(), { failures, scene } = network.draw(still);
  const failure = (reason: string, steps?: readonly (string | number)[]) => Object.assign(new Error(), { code: 'invalid', reason, ...steps && { steps } }) as unknown as LatkitError;
  const at = scene.marks!.findIndex(({ name }) => name === 'buses');
  expect(failures([failure('Invalid field.', ['marks', at, 'radius', 0]), failure('run: offline')]))
    .toEqual([{ path: 'network.buses.radius.0', message: 'Invalid field.' }, { path: 'network', message: 'run: offline' }]);
});
