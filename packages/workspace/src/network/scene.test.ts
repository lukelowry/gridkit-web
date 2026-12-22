import { testDocument, testState, testPartition } from '../../../formats/test/inputs.js';
import { caseReader, type CaseDocument, record, type State } from 'formats';
import { parseCase } from '../../test/cases.js';
import { testModels } from '../../../formats/test/models.js';
import { expect, it } from 'vitest';
import { field, Tiles, when } from 'latkit';
import input from '../../../formats/test/small.case.json';
import { partitionColumns } from './partition.js';
import { propertyGroups } from './properties.js';
import { drawingOf, positionOf, resolveNetwork } from './defaults.js';
import { voltagePalette } from './scales.js';
import { nodeOf } from './encoding.js';
import { createPreferences, type PreferencesState } from '../preferences/state.svelte.js';
import { testHost } from '../../test/host.js';
import type { RendererSettings } from '../preferences/renderer.js';
import type { MarkOptions } from './options.js';
import { contrast, rgbOf } from '../color.js';
import { isGeographic } from '../domain/data.js';
import { failuresOf, sceneFields, networkScene as resolveScene, sceneTables, type NetworkScene } from './scene.js';
import { defaultMarks } from './marks.js';
import { recordingName as runDataset, type RecordedOutput } from '../simulation/sampled.js';
import { networkPlan as resolvePlan } from './plan.js';
import { inspectState, summaryOf } from '../case/worker.js';

/** How a mark reads `output` of `table`'s rows from the run's recording. */
const readOf = (table: string, output: string) => JSON.stringify({ field: output, from: [runDataset, table] }).slice(1, -1);

type TestScene = Omit<Parameters<typeof resolvePlan>[0], 'layers' | 'summary' | 'state'> & NonNullable<Parameters<typeof resolveScene>[1]>
  & { mappings?: MarkOptions; geographic: boolean; state?: State | null };
const optionsOf = ({ mappings = {}, geographic, state = null, ...options }: TestScene) => ({ ...options,
  summary: { ...summaryOf(options.document, caseReader.monitoredOutputs(options.document)), geographic }, state: state && inspectState(options.document, state, 0),
  layers: { ...options.preferences.appearance, mappings } });
const networkScene = (options: TestScene) => resolveScene(resolvePlan(optionsOf(options)), options);
const networkPlan = (options: TestScene) => resolvePlan(optionsOf(options));

const fixture = () => parseCase(JSON.stringify(input));
const target = { collection: 'buses', class: 'Bus' } as const;
/** This browser's settings, mapping the network as `network` does, over the site's. */
const mapped = (network: unknown, stored: object = {}, site?: RendererSettings) => site ? createPreferences(testHost(), JSON.stringify({ ...stored, network }), site)
  : createPreferences(testHost(), JSON.stringify(stored), { network: JSON.parse(JSON.stringify(network)) });
const busMark = (options: unknown) => ({ id: 'buses', target, kind: 'vertices', options });
const scene = (document: CaseDocument, preferences: PreferencesState = createPreferences(testHost(), '{}'), mappings: MarkOptions = {}) =>
  networkScene({ document, preferences, mappings, geographic: isGeographic(document) });
const mark = (result: NetworkScene, id: string) =>
  result.scene.marks!.find(mark => mark.name === id) as unknown as Record<string, unknown> | undefined;
// The voltage palette on the light ground the theme's tokens resolve to without a palette.
const level = { colormap: voltagePalette(false), value: '$params.kv' };


it('draws branches out of service muted in their own mark, under a mapped visibility', () => {
  const document = testDocument(caseReader.network, fixture());
  const markers = [0.2, 0.4, 0.6, 0.8].map(at => ({ at, marker: 'rectangle' as const }));
  const preferences = mapped({ marks: defaultMarks().map(mark => mark.id === 'branches' ? { ...mark, options: { markers, visible: field('params.R').gt(0) } } : mark) });
  const options = { document, preferences, geographic: true, simulation: true };
  expect(JSON.stringify(mark(networkScene(options), 'branches'))).not.toContain('BranchState');
  const input = networkScene({ ...options, switching: true });
  expect(input.scene.marks!.filter(mark => mark.name?.startsWith('branches'))).toHaveLength(1);
  const drawn = mark(input, 'branches')!, color = JSON.stringify(drawn.color);
  expect(drawn.dash).toBe(false);
  expect(color).toContain('BranchState');
  expect(color).toMatch(/,0\.7\)/);
  // In service, a branch has no color of its own and keeps blending its ends' colors.
  expect(color).toContain('"otherwise":null');
  expect(drawn.markers).toHaveLength(markers.length);
  expect(drawn.markers).toEqual(mark(scene(document, preferences), 'branches')!.markers);
  expect(JSON.stringify(drawn.visible)).not.toContain('BranchState');
  expect(JSON.stringify(drawn.visible)).toContain('params.R');
  expect(JSON.stringify(mark(scene(document, preferences), 'branches'))).not.toContain('BranchState');
});

it('applies the threshold only to automatic glow while mapped geometry, labels and flow follow their samples', () => {
  const document = testDocument(caseReader.network, fixture(), testModels);
  const options = { color: { colormap: 'rdbu', value: '$mon.p1~change', domain: [-2, 2] }, label: { text: '$name' }, glow: { radius: 3 },
    width: { scale: [1, 6], value: { abs: ['$mon.p1~change'] }, domain: [0, 1] }, flow: { scale: [-60, 60], value: '$mon.p1~change', domain: [-1, 1] } };
  const preferences = (stored: object = {}) => mapped({ marks: defaultMarks().map(mark => mark.kind === 'edges'
    ? { ...mark, options } : { ...mark, options: { color: { colormap: 'rdbu', value: '$mon.Vm~change', domain: [-0.1, 0.1] } } }) }, stored);
  const recorded = [{ table: 'Branch', output: 'p1' }, { table: 'Bus', output: 'Vm' }];
  const network = networkScene({ document, preferences: preferences(), geographic: true, simulation: true, recorded });
  expect(network.scene.marks!.map(mark => mark.name)).toEqual(['branches', 'buses']);
  const branch = mark(network, 'branches')!;
  // Each row's mapped width is fitted as the network's own: a third of it at least, as the theme's stroke is.
  expect(branch).toMatchObject({ label: { text: '$name' }, width: { atLeast: { mul: [record(branch.width)?.atMost, expect.closeTo(1 / 3)] } } });
  for (const key of ['color', 'label', 'width', 'visible', 'flow'])
    expect(JSON.stringify(branch[key]) ?? '').not.toContain('"ge"');
  expect(JSON.stringify(branch.glow)).toContain('"ge"');
  expect(JSON.stringify(mark(network, 'buses')!.color)).not.toContain('"ge"');
  const manual = networkScene({ document, preferences: preferences(), geographic: true, simulation: true, recorded,
    mappings: { branches: { 'glow.opacity': { scale: [0, 1], value: '$mon.p1~change', domain: [-1, 1] } } } });
  const opacity = JSON.stringify(mark(manual, 'branches')!.glow);
  expect(opacity).toContain(readOf('Branch', 'p1'));
  expect(opacity).not.toContain('"ge"');
});

it('draws raised buses and their branch endpoints from the same vertex mark across the display threshold', () => {
  const preferences = createPreferences(testHost(), '{}');
  const mappings = { buses: { elevation: { scale: [-1, 1], value: '$derived.frequencyDeviation', domain: [-0.2, 0.2] } } };
  const network = networkScene({ document: testDocument(caseReader.network, fixture(), testModels), preferences, mappings, geographic: true,
    simulation: true, recorded: [{ table: 'Bus', output: 'frequencyDeviation' }] });
  const vertices = network.scene.marks!.filter(mark => 'vertices' in mark);
  expect(vertices).toHaveLength(1);
  expect(vertices[0]).toMatchObject({ name: 'buses', vertices: ['case', 'Bus'] });
  expect(vertices[0]).not.toHaveProperty('visible');
  expect(JSON.stringify(vertices[0]!.elevation)).toContain(readOf('Bus', 'frequencyDeviation'));
});

it('draws a colormap of a kind in the network palette of it, as its mapping reads, whatever changes color by', () => {
  const document = testDocument(caseReader.network, fixture(), testModels);
  const options = { color: { colormap: { kind: 'diverging' }, value: '$mon.p1~change', domain: [-2, 2] } };
  const magnitude = { color: { colormap: { kind: 'sequential' }, value: { abs: ['$mon.Vm~change'] }, domain: [0, 0.1] } };
  const marks = defaultMarks().map(mark => mark.id === 'branches' ? { ...mark, options } : mark.id === 'buses' ? { ...mark, options: magnitude } : mark);
  const color = (changeColor: string, id: string) => networkPlan({ document, preferences: mapped({ marks }, { changeColor }), geographic: true,
    simulation: true }).marks.find(mark => mark.id === id)!.options.color;
  for (const changeColor of ['signed', 'magnitude']) {
    expect(color(changeColor, 'branches')).toEqual({ colormap: 'rdbu', value: '$mon.p1~change', domain: [-2, 2] });
    expect(color(changeColor, 'buses')).toEqual({ colormap: 'viridis', value: { abs: ['$mon.Vm~change'] }, domain: [0, 0.1] });
  }
});

it('reads an output of a mark\'s table only once the run has installed it, and its fallback until then', () => {
  const document = testDocument(caseReader.network, fixture());
  const preferences = mapped({ marks: [busMark({ color: { colormap: 'rdbu', value: '$mon.Vm', domain: [0.9, 1.1] } })] });
  const color = (recorded: readonly RecordedOutput[]) => JSON.stringify(mark(networkScene({ document, preferences,
    geographic: true, simulation: true, recorded }), 'buses')!.color);
  const read = readOf('Bus', 'Vm');
  expect(color([])).not.toContain(read);
  expect(color([{ table: 'Bus', output: 'Va' }, { table: 'Branch', output: 'Vm' }])).not.toContain(read);
  expect(color([{ table: 'Bus', output: 'Vm' }])).toContain(read);
});

it('draws mappings over the inventory structure, with preferences as theme, controls, and layout', () => {
  const document = testDocument(caseReader.network, fixture());
  const network = scene(document);
  expect(network.scene.space).toEqual({ earth: { projection: 'mercator', grid: 'lines', atmosphere: false } });
  expect(mark(network, 'buses')).toMatchObject({
    vertices: ['case', 'Bus'], position: ['$placement.geographic.longitude', '$placement.geographic.latitude'], color: level,
  });
  expect(mark(network, 'branches')).toMatchObject({ edges: ['case', 'Branch'], ends: ['ports.bus1', 'ports.bus2'] });
  expect(network.scene.theme).toMatchObject({ edge: { color: null } });
  expect(network.scene.theme).toHaveProperty('grid.spacing', 24);
  expect(network.scene.controls).toEqual({ gestures: { twist: 'turn', slide: 'tilt' }, keyboard: true, hover: true, pickRadius: 6, cycle: false, motion: 'full', fps: 60,
    reach: 'space' });
  // With zoom on Ctrl or Cmd, the wheel scrolls the view, as a trackpad does.
  const modifier = scene(document, createPreferences(testHost(), JSON.stringify({ wheel: 'modifier' })));
  expect(modifier.scene.controls).toMatchObject({ gestures: { wheel: 'pan', 'control+wheel': 'zoom', 'meta+wheel': 'zoom' } });
  // Playback and comets draw a view at the frame rate chosen.
  expect(scene(document, createPreferences(testHost(), JSON.stringify({ frameRate: '30' }))).scene.controls).toMatchObject({ fps: 30 });
});

it('lets a map camera go anywhere on the earth, and a drawing\'s a wide way about its case, unless a view says otherwise', () => {
  const document = testDocument(caseReader.network, fixture()), preferences = createPreferences(testHost(), '{}');
  expect(networkScene({ document, preferences, geographic: true }).scene.controls).toMatchObject({ reach: 'space' });
  expect(networkScene({ document, preferences, geographic: false }).scene.controls).toMatchObject({ reach: { zoomOut: 4, pan: 4 } });
  expect(scene(document, mapped({ controls: { reach: 'fit' } })).scene.controls).toMatchObject({ reach: 'fit' });
});

it('runs parallel circuits side by side and draws comets as the preferences set them, in high contrast too', () => {
  const document = testDocument(caseReader.network, fixture());
  const theme = (stored: object = {}) => scene(document, createPreferences(testHost(), JSON.stringify(stored))).scene.theme;
  expect(theme()).toMatchObject({ edge: { parallel: { converge: 'fan', gap: 2 } }, flow: { spacing: 64, length: 24, width: 4 } });
  // Comets take the ground's color unless chosen, which every stroke is fitted to read on, a custom ground too.
  expect(JSON.stringify(theme())).toContain('"flow":{"color":"var(--color-bg)"');
  expect(theme({ networkBackground: '#102030' })).toMatchObject({ background: '#102030', flow: { color: '#102030' } });
  expect(scene(document, mapped({ theme: { background: '#203040' } })).scene.theme).toMatchObject({ background: '#203040', flow: { color: '#203040' } });
  expect(theme({ parallelBranches: 'straight', parallelGap: 1.5, flowColor: '#ff0000', flowSpacing: 40 }))
    .toMatchObject({ edge: { parallel: { converge: 'straight', gap: 1.5 } }, flow: { color: '#ff0000', spacing: 40 } });
  expect(theme({ parallelBranches: 'overlap' })).toMatchObject({ edge: { parallel: null } });
  expect(theme({ contrast: 'high' })).toMatchObject({ edge: { width: 2.5, parallel: { converge: 'fan' } } });
});

it('sizes the network in latkit\'s lengths, and orders overlapping buses by kV, and branches by their higher end\'s, alongside layout', () => {
  const document = testDocument(caseReader.network, fixture());
  const network = scene(document), buses = mark(network, 'buses')!, drawing = drawingOf(document, 'geographic');
  expect(mark(network, 'branches')).toHaveProperty('priority', field('params.kv').of('ports.bus1').max(field('params.kv').of('ports.bus2')).toJSON());
  // Geographic position lengths and elevation are degrees of arc.
  const branch = Math.hypot(0.1, 0.1);
  expect(Math.abs(Math.log2(drawing.spacing / branch))).toBeLessThanOrEqual(0.125);
  expect(buses).toMatchObject({ radius: { units: drawing.spacing / 4, atLeast: .5, atMost: 5 }, priority: '$params.kv' });
  expect(drawing.height).toBe(drawing.extent * 0.15);
  expect(network.scene.layout).toBe('none');
  // A bus the case does not place is laid out while the mark keeps its priority.
  const value = fixture();
  const unplaced = testDocument(caseReader.network, { ...value, buses: [...value.buses, { number: 3, class: 'Bus', name: 'Unplaced', params: {} }] });
  const laid = scene(unplaced);
  expect(laid.scene.layout).toBe('stress');
  expect(mark(laid, 'buses')).toHaveProperty('priority', '$params.kv');
});

it('draws a lone positioned bus in pixels without inventing a geographic branch spacing', () => {
  const value = fixture(), document = testDocument(caseReader.network, { ...value, buses: [value.buses[0]!], devices: [] });
  expect(drawingOf(document, 'geographic')).toEqual({ extent: 0, spacing: 0, height: 0, placed: true });
  expect(mark(scene(document), 'buses')).not.toHaveProperty('radius');
});



it('reports unsupported Network mark targets without losing supported marks', () => {
  const network = scene(testDocument(caseReader.network, fixture()), mapped({ marks: [...defaultMarks(), { id: 'signal-edges', target: { collection: 'signals' }, kind: 'edges', options: {} }] }));
  expect(network.scene.marks!.map(mark => mark.name)).toEqual(['branches', 'buses']);
  expect(network.diagnostics).toEqual([expect.objectContaining({ path: 'network.marks.signal-edges', code: 'unsupported' })]);
});

it('applies case mappings and interaction preferences to the Network', () => {
  const document = testDocument(caseReader.network, fixture()), preferences = createPreferences(testHost(), '{}');
  preferences.editor(preferences.siteMarks(document).find(mark => mark.id === 'buses')!).set('marker', 'diamond');
  const mappings = { buses: { radius: field('params.kv').scale(3, 10).toJSON() } };
  preferences.set('pickRadius', 15);
  preferences.set('networkMinRadius', 1);
  preferences.set('networkGridSpacing', 64);
  const network = scene(document, preferences, mappings), drawing = drawingOf(document, 'geographic');
  // A mapped size reads in pixels where the network's own sizes are fitted, and shrinks with them as the view zooms out.
  expect(mark(network, 'buses')).toMatchObject({ marker: 'diamond', label: null,
    radius: { units: { mul: [{ scale: [3, 10], value: '$params.kv' }, drawing.spacing / 4 / 5] }, atLeast: { mul: [{ scale: [3, 10], value: '$params.kv' }, 1 / 5] },
      atMost: { scale: [3, 10], value: '$params.kv' } } });
  expect(network.scene.controls).toMatchObject({ pickRadius: 15 });
  expect(network.scene.theme).toHaveProperty('grid.spacing', 64);
});

it('fits a mapped radius to the output of each row, and uses mapped pixels when the theme radius is zero', () => {
  const document = testDocument(caseReader.network, fixture()), radius = { scale: [10, 2], value: '$params.kv' };
  const mappings = { buses: { radius } };
  expect(mark(scene(document, createPreferences(testHost(), '{}'), mappings), 'buses')?.radius).toMatchObject({ atMost: radius });
  expect(mark(scene(document, mapped({ theme: { vertex: { radius: 0 } } }), mappings), 'buses')?.radius).toEqual(radius);
});

it('labels numeric fields as latkit writes numbers, and shows a bus class mark only for its rows', () => {
  const network = scene(testDocument(caseReader.network, fixture()), mapped({ marks: [busMark({ label: { text: '$number' } }),
    { id: 'infinite', target: { collection: 'buses', class: 'BusInfinite' }, kind: 'vertices', options: {} }] }));
  expect(mark(network, 'buses')?.label).toEqual({ text: '$number' });
  expect(mark(network, 'infinite')?.visible).toEqual({ is: ['$class', 'BusInfinite'] });
});



it('keeps native label mappings before a field has its first value', () => {
  const document = testDocument(caseReader.network, parseCase(JSON.stringify({ ...input, buses: [],
    devices: [{ class: 'Ieeet1', id: 'exciter', ports: {}, params: {} }],
  })));
  expect(mark(scene(document, mapped({ marks: [busMark({ label: { text: '$name' } })] })), 'buses')?.label).toEqual({ text: '$name' });
});

it('hands latkit mappings it cannot read, names each by its mapping where latkit draws it as if unset, and keeps them saved', () => {
  const own = { marks: [{ id: 'buses', target, kind: 'vertices', options: { radius: { newFunction: '$params.kv' }, futureChannel: [1, 2] } }] };
  const preferences = mapped(own);
  const network = scene(testDocument(caseReader.network, fixture()), preferences), index = network.entries.findIndex(entry => entry?.mark.id === 'buses');
  expect(mark(network, 'buses')).toMatchObject({ radius: { newFunction: '$params.kv' }, futureChannel: [1, 2] });
  const steps = ['marks', index, 'radius', 'a.b', 0] as const;
  const failure = Object.assign(new Error('The drawing failed.'), { code: 'invalid' as const, steps, reason: 'Invalid field.' });
  expect(failuresOf(network, [failure])).toEqual([{ path: 'network.marks.buses.options.radius["a.b"][0]', code: 'invalid', steps, message: 'Invalid field.' }]);
  expect(preferences.site.network).toEqual(own);
});

it('preserves failed result reads as network diagnostics', () => {
  const network = scene(testDocument(caseReader.network, fixture()), createPreferences(testHost(), '{}'));
  const failure = Object.assign(new Error(), { code: 'io' as const, reason: 'run: offline' });
  expect(failuresOf(network, [failure])).toEqual([{ path: 'network', code: 'io', message: 'run: offline' }]);
});

it('rejects unsafe radii in favor of inherited values and accepts a valid scale', () => {
  const document = testDocument(caseReader.network, fixture());
  expect(scene(document, mapped({ marks: [busMark({ radius: -1 })] })).diagnostics)
    .toEqual([expect.objectContaining({ path: 'site.network.marks[0].options.radius' })]);
  const scaled = scene(document, mapped({ marks: [busMark({ radius: { scale: [3, 10], value: '$params.kv' } })] }));
  expect(scaled.diagnostics).toEqual([]);
  expect(mark(scaled, 'buses')?.radius).toMatchObject({ units: { mul: [{ scale: [3, 10], value: '$params.kv' }, expect.any(Number)] },
    atMost: { scale: [3, 10], value: '$params.kv' } });
});

it('keeps advanced Network expressions', () => {
  const preferences = mapped({ marks: [busMark({ color: when(field('params.kv').gt(200)).then('#ff0000').otherwise('#0000ff') })] });
  expect(mark(scene(testDocument(caseReader.network, fixture()), preferences), 'buses')?.color).toHaveProperty('when');
});

it('inherits voltage color on a flat network while preserving browser overrides over the site\'s', () => {
  const document = testDocument(caseReader.network, fixture()), preferences = createPreferences(testHost(), '{}');
  const network = () => mark(scene(document, preferences), 'buses');
  // Elevation reads in the drawing's heights.
  const height = drawingOf(document, isGeographic(document) ? 'geographic' : 'network').height;
  expect(network()).toMatchObject({ color: level });
  expect(network()).not.toHaveProperty('elevation');
  expect(scene(document, preferences).diagnostics).toEqual([]);
  // While results play, a bus colors by its magnitude, and still lies flat.
  const playing = mark(networkScene({ document, preferences, geographic: true, simulation: true, recorded: [{ table: 'Bus', output: 'Vm' }] }), 'buses')!;
  expect(JSON.stringify(playing.color)).toContain(readOf('Bus', 'Vm'));
  expect(playing).not.toHaveProperty('elevation');
  const mappings = { buses: { elevation: 0.5 } };
  expect(mark(scene(document, preferences, mappings), 'buses')).toMatchObject({ color: level, elevation: { fallback: [{ mul: [0.5, height] }, 0] } });
  const site = { network: { marks: [busMark({ color: '#123456', elevation: 0.25 })] } } as RendererSettings;
  const customized = createPreferences(testHost(), '{}', site);
  expect(mark(scene(document, customized, mappings), 'buses')).toMatchObject({ color: '#123456', elevation: { fallback: [{ mul: [0.5, height] }, 0] } });
});

it('keeps a plane network fittable when its elevation mapping reads an unpopulated field', () => {
  const document = testDocument(caseReader.network, fixture()), preferences = createPreferences(testHost(), '{}');
  expect(document.rows('buses').every(row => !row.placement.network)).toBe(true);
  const mappings = { buses: { elevation: '$placement.network.y' } };
  const network = networkScene({ document, preferences, mappings, geographic: false });
  expect(mark(network, 'buses')?.elevation).toEqual({
    fallback: [{ mul: ['$placement.network.y', drawingOf(document, 'network').height] }, 0],
  });
});

const fills = new Tiles('fills', 'map.pmtiles'), boundaries = new Tiles('boundaries', 'map.pmtiles');

it('applies the projection preference to the current view and restores the site camera on reset', () => {
  const document = testDocument(caseReader.network, fixture());
  const preferences = mapped({ space: { earth: { projection: 'globe' } }, camera: { pitch: 30, zoom: 6 } });
  expect(preferences.value.defaultProjection).toBe('globe');
  preferences.set('defaultProjection', 'flat');
  expect(scene(document, preferences)).toMatchObject({ camera: { pitch: 0, zoom: 6 }, scene: { space: { earth: { projection: 'mercator' } } } });
  preferences.reset('defaultProjection');
  expect(scene(document, preferences)).toMatchObject({ camera: { pitch: 30, zoom: 6 }, scene: { space: { earth: { projection: 'globe' } } } });
  const standard = createPreferences(testHost(), '{}');
  standard.set('defaultProjection', 'tilt');
  expect(scene(document, standard).camera).toEqual({ pitch: 45 });
  standard.set('defaultProjection', 'flat');
  expect(scene(document, standard).camera).toBeUndefined();
});

it('draws geography under the case and applies the globe and grid choices', () => {
  const document = testDocument(caseReader.network, fixture()), preferences = createPreferences(testHost(), JSON.stringify({ networkGrid: false, defaultProjection: 'globe' }));
  const geography = [{ table: fills.table('land:polygons'), kind: 'land' }, { table: fills.table('lakes:polygons'), kind: 'water' },
    { table: boundaries.table('coastline:lines'), kind: 'lines' }] as const;
  const network = networkScene({ document, preferences, geographic: true, geography });
  expect(network.scene.space).toEqual({ earth: { projection: 'globe', grid: 'off', atmosphere: false } });
  const theme = { focus: { dim: 1 } };
  expect(network.scene.marks!.slice(0, 3)).toEqual([{ areas: fills.table('land:polygons'), pick: false, theme },
    { areas: fills.table('lakes:polygons'), pick: false, theme, color: 'var(--color-graph-water)' }, { lines: boundaries.table('coastline:lines'), width: 1, pick: false, theme }]);
  expect(network.scene.theme).toMatchObject({ line: { color: 'var(--color-graph-line)' },
    earth: { ground: 'var(--color-graph-water)' }, area: { color: 'var(--color-surface-2)' } });
  // A selection glows, and leaves everything else, its land and lakes too, as opaque as it was.
  expect(network.scene.theme).toMatchObject({ focus: { dim: 1 } });
  const chosen = createPreferences(testHost(), JSON.stringify({ networkOceanColor: '#103050' }));
  expect(networkScene({ document, preferences: chosen, geographic: true, geography }).scene.theme).toMatchObject({ earth: { ground: '#103050' } });
  const lines = networkScene({ document, preferences, geographic: true, geography: [geography[2]] }).scene;
  expect(lines.theme).toMatchObject({ earth: { ground: 'var(--color-surface-2)' } });
  expect([lines.tables, lines.marks![0]]).toEqual([undefined, { lines: boundaries.table('coastline:lines'), width: 1, pick: false, theme }]);
  expect(lines.marks!.some(mark => 'areas' in mark)).toBe(false);
  expect(network.entries.slice(0, 3)).toEqual([null, null, null]);
  expect(network.entries[3]?.mark.id).toBe('branches');
  expect(lines.marks![1]).toMatchObject({ edges: ['case', 'Branch'] });
  // A drawing has no geography.
  const flat = networkScene({ document, preferences, geographic: false, geography });
  expect(flat.scene.space).toEqual({ plane: { grid: 'off' } });
  expect(flat.scene.marks![0]).toMatchObject({ edges: ['case', 'Branch'] });
  // Nor does asking for the earth give it one: without coordinates there, the case stays on its drawing.
  const asked = networkScene({ document, preferences: mapped({ space: 'earth' }, { networkGrid: false }), geographic: false, geography });
  expect(asked.scene.space).toEqual(flat.scene.space);
  expect(mark(asked, 'buses')!.position).toEqual(mark(flat, 'buses')!.position);
});

it('keeps bus and branch priorities independent of mapped elevation', () => {
  const document = testDocument(caseReader.network, fixture());
  const preferences = createPreferences(testHost());
  const elevation = { scale: [0, 2], value: '$params.kv' };
  const network = scene(document, preferences, { buses: { elevation } });
  const buses = mark(network, 'buses')!;
  expect(network.diagnostics).toEqual([]);
  expect(buses).toMatchObject({ priority: '$params.kv', elevation: {
    fallback: [{ mul: [elevation, drawingOf(document, 'geographic').height] }, 0],
  } });
  expect(mark(network, 'branches')!.priority).toEqual(field('params.kv').of('ports.bus1').max(field('params.kv').of('ports.bus2')).toJSON());

  const custom = scene(document, preferences, { buses: { elevation, priority: 5 } });
  expect(mark(custom, 'buses')!.priority).toBe(5);
  const unset = scene(document, preferences, { buses: { priority: null } });
  expect(mark(unset, 'buses')!.priority).toBeNull();
});

it('draws buses over the branches that meet them and keeps each mapping beside its mark', () => {
  const network = scene(testDocument(caseReader.network, fixture()), createPreferences(testHost()));
  const kinds = network.scene.marks!.map(mark => 'vertices' in mark ? 'vertices' : 'edges');
  expect(kinds.lastIndexOf('edges')).toBeLessThan(kinds.indexOf('vertices'));
  network.scene.marks!.forEach((drawn, index) => {
    const entry = network.entries[index];
    expect(String(drawn.name).startsWith(entry!.mark.id)).toBe(true);
  });
});

const dark = { background: '#060404', vertex: '#d65b65', line: '#6d6767', text: '#e8e3e3', grid: '#282322', surface: '#1a1514', water: '#091821', raised: '#140f0f', hover: '#e8e3e380', selected: '#e8e3e3' };
const light = { background: '#f8f5f4', vertex: '#5b1c22', line: '#8a8584', text: '#1f1a1a', grid: '#ddd8d7', surface: '#ede9e8', water: '#deeef8', raised: '#faf8f7', hover: '#1f1a1a80', selected: '#1f1a1a' };
const colorsOf = (map: unknown) => (map as { colors: (string | [number, string])[] }).colors.map(entry => Array.isArray(entry) ? entry[1] : entry);
const readsOn = (colors: readonly string[], grounds: readonly string[], floor: number) => {
  for (const color of colors) for (const ground of grounds) expect(contrast(rgbOf(color)!, rgbOf(ground)!)).toBeGreaterThanOrEqual(floor);
};

it('keeps every colormap at 4.5:1 with the background, or 7:1 with wider marks in high contrast, leaving mapped colormaps as mapped', () => {
  const document = testDocument(caseReader.network, fixture());
  const network = networkScene({ document, preferences: mapped({ marks: [busMark({ color: { colormap: 'viridis', value: '$params.kv' } })] }, { theme: 'dark' }), palette: dark, geographic: true });
  expect(mark(network, 'buses')!.color).toEqual({ colormap: 'viridis', value: '$params.kv' });
  expect(network.scene.theme).toMatchObject({ contrast: 4.5 });
  const high = networkScene({ document: testDocument(caseReader.network, fixture()), preferences: createPreferences(testHost(), JSON.stringify({ theme: 'dark', contrast: 'high' })),
    palette: dark, geographic: true });
  expect(high.scene.theme).toMatchObject({ contrast: 7, vertex: { radius: 7 }, edge: { width: 2.5 } });
});

it('draws a colormap of a kind alone in the network\'s palette of it, on the land, map lines, and contrast the settings choose', () => {
  const document = testDocument(caseReader.network, fixture());
  const preferences = createPreferences(testHost(), JSON.stringify({ divergingPalette: ['#000000', '#ffffff', '#000000'], sequentialPalette: 'magma',
    networkLandColor: '#101010', networkMapColor: '#202020', networkContrast: 1, outOfServiceColor: '#ff0000' }));
  const mappings = {
    buses: { color: { colormap: { kind: 'diverging' }, value: '$params.kv' } },
    branches: { color: { colormap: { kind: 'sequential' }, value: '$params.R' } },
  };
  const network = networkScene({ document, preferences, mappings, geographic: true, simulation: true, switching: true });
  expect(mark(network, 'buses')!.color).toEqual({ colormap: { kind: 'diverging', colors: ['#000000', '#ffffff', '#000000'] }, value: '$params.kv' });
  expect(JSON.stringify(mark(network, 'branches')!.color)).toContain('{"colormap":"magma","value":"$params.R"}');
  // An out-of-service branch takes the color chosen.
  expect(JSON.stringify(mark(network, 'branches')!.color)).toContain(',"#ff0000"]]');
  expect(network.scene.theme).toMatchObject({ contrast: 1, line: { color: '#202020' }, earth: { ground: '#101010' } });
  const high = createPreferences(testHost(), JSON.stringify({ contrast: 'high', networkContrast: 1 }));
  expect(networkScene({ document, preferences: high, geographic: true }).scene.theme).toMatchObject({ contrast: 7 });
});

it('draws voltage levels in bands that read on each ground, from the background\'s palette', () => {
  for (const [palette, theme] of [[light, 'light'], [dark, 'dark']] as const) {
    const network = networkScene({ document: testDocument(caseReader.network, fixture()), preferences: createPreferences(testHost(), JSON.stringify({ theme })), palette, geographic: true });
    const color = mark(network, 'buses')!.color as { colormap: unknown; domain: unknown };
    expect(color).toMatchObject({ colormap: voltagePalette(theme === 'dark') });
    expect(color).not.toHaveProperty('domain');
    // Over land and over the ocean alike.
    readsOn(colorsOf(color.colormap), [palette.background, palette.surface, palette.water], 4.5);
  }
});

it('keeps the color of a missing value at the floor every colormap keeps', () => {
  for (const [palette, theme, floor] of [[light, 'light', 4.5], [dark, 'dark', 4.5], [light, 'light', 7]] as const) {
    const preferences = createPreferences(testHost(), JSON.stringify({ theme, contrast: floor === 7 ? 'high' : 'system' }));
    // A map's ocean, under its land, is a ground too.
    const network = networkScene({ document: testDocument(caseReader.network, fixture()), preferences, palette, geographic: true,
      geography: [{ table: fills.table('land:polygons'), kind: 'land' }] });
    const missing = rgbOf(String(network.scene.theme && typeof network.scene.theme === 'object' ? network.scene.theme.missing : ''))!;
    for (const ground of [palette.background, palette.surface, palette.water]) expect(contrast(missing, rgbOf(ground)!)).toBeGreaterThanOrEqual(floor);
  }
});



it('applies Network atmosphere and selection preferences', () => {
  const preferences = createPreferences(testHost(), JSON.stringify({ networkAtmosphere: true, cycle: true }));
  const network = scene(testDocument(caseReader.network, fixture()), preferences);
  expect(network.scene.space).toEqual({ earth: { projection: 'mercator', grid: 'lines', atmosphere: true } });
  expect(network.scene.controls).toMatchObject({ cycle: true });
});

it('sizes an explicitly chosen network layout from its own coordinates even in a geographic case', () => {
  const document = testDocument(caseReader.network, fixture());
  const network = scene(document, mapped({ space: 'plane' }));
  expect(network.scene.space).toHaveProperty('plane');
  const drawing = drawingOf(document, 'network');
  expect(mark(network, 'buses')).toMatchObject({ position: positionOf('network'), radius: { units: drawing.spacing / 4 } });
  expect(drawing.height).toBe(drawing.extent * 0.15);
  expect(network.scene.layout).toBe('stress');
});

it('shares resolved native sizes and palette between defaults and marks', () => {
  const document = testDocument(caseReader.network, fixture());
  const preferences = mapped({ theme: { background: '#060404', vertex: { radius: 9 }, edge: { width: 3 } } });
  const drawing = drawingOf(document, 'geographic');
  const resolved = resolveNetwork({ source: { geographic: true, drawing: summaryOf(document, caseReader.monitoredOutputs(document)).drawing, fields: target => document.fields(target) },
    preferences: preferences.value, layers: preferences.appearance });
  const busMark = resolved.marks.find(mark => mark.id === 'buses')!;
  if (busMark.kind !== 'vertices') throw new Error('Buses must be vertices.');
  const direct = busMark.options;
  expect(direct).toMatchObject({ radius: { units: drawing.spacing / 4, atMost: 9 },
    color: { value: '$params.kv', colormap: voltagePalette(true) } });
  const network = scene(document, preferences);
  expect(mark(network, 'buses')!.radius).toEqual(direct.radius);
  const branch = mark(network, 'branches')!;
  expect(branch.width).toMatchObject({ units: drawing.spacing * 3 / 40, atMost: 3 });
});

it('keeps additional native marks independent of inventory defaults and preserves explicit sizes', () => {
  const document = testDocument(caseReader.network, fixture());
  const preferences = mapped({ marks: [busMark({ radius: { units: 0.02, atLeast: 2 } }),
    { id: 'additional', target, kind: 'vertices', options: { visible: true } }] });
  const resolved = resolveNetwork({ source: { geographic: true, drawing: summaryOf(document, caseReader.monitoredOutputs(document)).drawing,
    fields: target => document.fields(target) }, preferences: preferences.value, layers: preferences.appearance });
  expect(resolved.marks.find(mark => mark.id === 'additional')!.options).toEqual({ visible: true });
  expect(mark(scene(document, preferences), 'buses')!.radius).toEqual({ units: 0.02, atLeast: 2 });
});

it('frames and loads only case tables when a scene also has local symbols or geography', () => {
  const input: NetworkScene = { categories: [], entries: [], diagnostics: [], scene: {
    space: { plane: { y: 'down' } }, tables: { Bus: { fields: { x: [1] } } },
    marks: [{ vertices: 'Bus' }, { lines: boundaries.table('coastline:lines') }, { areas: fills.table('land:polygons') }, { edges: ['case', 'Branch'] }],
  } };
  expect([...sceneTables(input)]).toEqual(['Branch']);
  expect([...sceneFields(input, testDocument(caseReader.network, fixture())).case.keys()]).toEqual(['Branch']);
});

it('inherits native earth grid, camera and gesture fields across the site\'s settings and the browser\'s', () => {
  const document = testDocument(caseReader.network, fixture());
  const site = { network: { space: { earth: { projection: 'globe', daylight: 120 } }, camera: { zoom: 5 }, controls: { gestures: { primary: 'pan' } } } } as RendererSettings;
  const result = scene(document, mapped({ space: { earth: { grid: { dots: { step: 3 } } } }, camera: { bearing: 10 },
    controls: { gestures: { wheel: 'zoom' } }, layout: { stress: { gap: 3 } }, title: 'Study', theme: { contrast: 8 } }, {}, site));
  expect(result.scene).toMatchObject({ space: { earth: { projection: 'globe', grid: { dots: { step: 3 } }, daylight: 120 } },
    controls: { gestures: { primary: 'pan', wheel: 'zoom' } }, title: 'Study', layout: { stress: { gap: 3 } }, theme: { contrast: 8 } });
  expect(result.camera).toEqual({ zoom: 5, bearing: 10 });
  const invalid = scene(document, mapped({ space: { earth: null }, camera: { zoom: 'invalid' } }, {}, site));
  expect(invalid.scene.space).toHaveProperty('earth.projection', 'globe');
  expect(invalid.diagnostics.map(issue => issue.path)).toEqual(expect.arrayContaining(['browser.network.space', 'browser.network.camera']));
});

it('uses the state for a color and inherits the site color when a state or a row is missing', async () => {
  const document = testDocument(caseReader.network, fixture());
  const preferences = mapped({ marks: [busMark({ color: '#112233' })] });
  const mappings = { buses: { color: { colormap: 'viridis', value: '$state.Vr' } } };
  const state = await testState({ header: {}, buses: { 1: { Vr: 0.95 } } });
  const options = { document, preferences, mappings, geographic: false };
  expect(mark(networkScene({ ...options, state }), 'buses')?.color).toEqual({
    fallback: [{ colormap: 'viridis', value: { field: 'state.Vr', from: ['state', 'Bus'] } }, '#112233'],
  });
  expect(mark(networkScene({ ...options, state: null }), 'buses')?.color).toBe('#112233');
});

it('requests only drawn fields, referenced rows and explicit joins, in reference order', () => {
  const document = testDocument(caseReader.network, fixture(), testModels);
  const input: NetworkScene = { categories: [], entries: [], diagnostics: [], scene: { space: 'plane', marks: [
    { edges: ['case', 'Branch'], ends: ['ports.bus1', 'ports.bus2'],
      color: { field: 'params.kv', of: 'ports.bus1' }, width: { field: 'state.tap', from: ['state', 'Branch'] } },
    { vertices: ['case', 'Bus'], radius: { field: 'params.R', from: ['case', 'LoadZ'] },
      elevation: { field: 'mon.Vm', from: ['run', 'Bus'] } },
  ] } };
  const fields = sceneFields(input, document);
  expect([...fields.case.keys()]).toEqual(['Bus', 'Branch', 'LoadZ']);
  expect(fields.case.get('Bus')).toEqual(new Set(['params.kv']));
  expect(fields.case.get('Branch')).toEqual(new Set(['ports.bus1', 'ports.bus2']));
  expect(fields.case.get('LoadZ')).toEqual(new Set(['params.R']));
  expect(fields.state.get('Branch')).toEqual(new Set(['state.tap']));
});

it('maps partition membership on the existing buses and lets branches take their endpoint colors', async () => {
  const document = testDocument(caseReader.network, fixture(), testModels);
  const partition = await testPartition({ name: 'Network', partitions: [
    { name: 'East', internal: [1], external: [2] }, { name: 'West', external: [2] },
  ] });
  const options = { document, partition, geographic: true, preferences: createPreferences(testHost(), '{}') };
  const plan = networkPlan(options), input = resolveScene(plan);
  expect(input.diagnostics).toEqual([]);
  expect(input.scene.marks!.map(mark => mark.name)).toEqual(['branches', 'buses']);
  expect(mark(input, 'branches')!.color).toBeUndefined();
  expect(mark(input, 'buses')).toMatchObject({
    legend: { title: 'Partition' },
    color: { value: { field: 'partition.name', from: ['partition', 'Bus'] },
      colormap: { kind: 'categorical', categories: ['East', 'West', 'External'] } },
  });
  const fields = sceneFields(input, document);
  expect(fields.partition).toEqual(new Set(['partition.name']));
  expect(fields.case.get('Bus')).not.toContain('partition.name');
  expect(partitionColumns(partition, fields.partition)).toEqual({ 'partition.name': ['East', 'External'] });
  expect(plan.sampled).toEqual([]);
  expect(plan.fields({ collection: 'devices', class: 'Branch' }).filter(field => field.id.startsWith('partition.')).map(field => field.kind))
    .toEqual(['bool', 'bool', 'bool', 'bool']);
  const buses = propertyGroups(plan, {}, null).find(group => group.mark.id === 'buses')!;
  const color = buses.rows.find(row => row.path === 'color')!;
  expect(color.inherits).toEqual(['partition.name']);
  expect(input.categories).toEqual([{ title: 'Partition', names: ['East', 'West', 'External'] }]);
  expect(color.scale?.encoding).toMatchObject({ kind: 'colormap', field: 'partition.name' });
  const visible = buses.rows.find(row => row.path === 'visible')!;
  expect(visible.signals.map(field => visible.signalLabel(field.id))).toEqual(['Internal buses', 'External buses', 'East', 'West']);
  const mappings = { buses: { visible: '$partition.member.1', 'label.text': '$partition.name', color: '#123456' } };
  const chosen = networkScene({ ...options, mappings });
  expect(mark(chosen, 'buses')).toMatchObject({ color: '#123456', visible: { field: 'partition.member.1', from: ['partition', 'Bus'] } });
  const member = field('partition.member.1').from(['partition', 'Bus']);
  expect(mark(chosen, 'branches')!.visible).toEqual(member.of('ports.bus1').and(member.of('ports.bus2')).toJSON());
  const override = networkScene({ ...options, mappings: { ...mappings, branches: { visible: true } } });
  expect(mark(override, 'branches')!.visible).toBe(true);
  expect(mark(chosen, 'buses')!.legend).toBeUndefined();
  expect(chosen.categories).toEqual([]);
  expect(sceneFields(chosen, document).partition).toEqual(new Set(['partition.member.1', 'partition.name']));
  const flags = partitionColumns(partition, new Set(['partition.member.0', 'partition.member.1', 'partition.internal', 'partition.external']));
  expect(flags).toEqual({ 'partition.member.0': new Uint8Array([1, 1]), 'partition.member.1': new Uint8Array([0, 1]),
    'partition.internal': new Uint8Array([1, 0]), 'partition.external': new Uint8Array([0, 1]) });
  const run = networkPlan({ ...options, simulation: true });
  expect(run.wanted()).toEqual(networkPlan({ ...options, simulation: true, partition: null }).wanted());
  const mapped = networkScene({ ...options, simulation: true, mappings: { buses: { color: nodeOf(color.encoding) } } });
  expect(mark(mapped, 'buses')!.color).toEqual(mark(input, 'buses')!.color);
});

it('keeps labels and membership filters available beyond the categorical color limit', async () => {
  const document = testDocument(caseReader.network, fixture(), testModels);
  const partition = await testPartition({ name: 'Network', partitions: Array.from({ length: 256 }, (_, i) =>
    ({ name: String(i), external: [1, 2] })) });
  const options = { document, partition, geographic: false, preferences: createPreferences(testHost(), '{}') };
  const plan = networkPlan(options), input = resolveScene(plan);
  expect(mark(input, 'buses')!.color).toEqual(mark(networkScene({ ...options, partition: null }), 'buses')!.color);
  const rows = propertyGroups(plan, {}, null).find(group => group.mark.id === 'buses')!.rows;
  const signals = (path: string) => rows.find(row => row.path === path)!.signals.map(({ id }) => id);
  expect(signals('color')).not.toContain('partition.name');
  expect(signals('label.text')).toContain('partition.name');
  expect(signals('visible')).toContain('partition.member.255');
});

it('keeps categorical legends and accessible labels in sync with derived recordings and explicit legend settings', () => {
  const document = testDocument(caseReader.network, fixture(), testModels);
  const color = { colormap: { kind: 'categorical', colors: ['#123456'], values: [60], categories: ['Nominal'] }, value: '$derived.busFrequency' };
  const options = { document, geographic: false, simulation: true, preferences: createPreferences(testHost(), '{}') };
  const mappings = { buses: { color } };
  const waiting = networkScene({ ...options, mappings });
  expect(waiting.categories).toEqual([]);
  const recorded = [{ table: 'Bus', output: 'frequencyDeviation' }];
  const shown = networkScene({ ...options, recorded, mappings: { buses: { color, legend: { title: 'Frequency' } } } });
  expect(shown.categories).toEqual([{ title: 'Frequency', names: ['Nominal'] }]);
  const hidden = networkScene({ ...options, recorded, mappings: { buses: { color, legend: null } } });
  expect(hidden.categories).toEqual([]);
});
