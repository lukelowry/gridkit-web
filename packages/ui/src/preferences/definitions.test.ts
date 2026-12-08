import { expect, it, vi } from 'vitest';
import { CaseDocument, parseCase } from '@gridkit/library';
import { entriesOf } from '../domain/entries.js';
import { classesOf, tableSource } from '../table/rows.js';
import { modelColumns } from '../table/columns.js';
import { tables } from '../rendering/data.js';
import { resolveMappings } from '../mappings/resolve.js';
import { createPreferences } from './state.svelte.js';
import { monitorIssue, monitorOptions, rendererSchema, resultPolicy } from './renderer.js';
import { defaultResultPolicy } from '../simulation/result-policy.js';
import { defaults, geographyOf, preferenceFields, type PreferenceKey } from './definitions.js';
import { networkThemes } from './themes.js';
import fixture from '../../../library/test/small.case.json';

it('keeps preference drafts local until Apply and saves appearance on Apply', () => {
  const stored = new Map<string, string>();
  const save = vi.fn((key: string, value: string) => stored.set(key, value));
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: save });
  try {
    const preferences = createPreferences();
    const draft = createPreferences(preferences.serialize());
    draft.set('theme', 'dark');
    draft.setNetwork({ ease: 2 });
    expect(save).not.toHaveBeenCalled();
    expect(preferences.value.theme).toBe('system');
    preferences.apply(draft.serialize());
    expect(save).toHaveBeenCalledTimes(2);
    const restored = createPreferences();
    expect(restored.value.theme).toBe('dark');
    expect(restored.network).toEqual(draft.network);
    expect(JSON.parse(stored.get('gridkit.renderer')!)).not.toHaveProperty('mappings');
  } finally { vi.unstubAllGlobals(); }
});

it('discards saved renderer bindings and State layout while keeping Model columns and theme', () => {
  const model = { Bus: { columns: [], widths: { id: 165 }, sort: null } };
  const stored = new Map([
    ['gridkit.renderer', JSON.stringify({ mappings: { buses: { radius: '$number' } }, network: { ease: 2 } })],
    ['gridkit.preferences', JSON.stringify({ theme: 'dark', tables: { model, state: model } })],
  ]);
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key), removeItem: (key: string) => stored.delete(key),
    setItem: (key: string, value: string) => stored.set(key, value) });
  try {
    const preferences = createPreferences();
    expect(stored.has('gridkit.renderer')).toBe(false);
    expect(preferences.value.theme).toBe('dark');
    expect(preferences.modelTable.get('Bus').widths.id).toBe(165);
    expect(JSON.parse(stored.get('gridkit.preferences')!)).toEqual({ theme: 'dark', tables: { model } });
  } finally { vi.unstubAllGlobals(); }
});

it('discards retired monitor field settings while preserving unrelated preferences', () => {
  const network = { ease: 2 }, plot = { colorBy: 'value' };
  const stored = new Map([
    ['gridkit.renderer', JSON.stringify({ network, plot, styles: { Bus: { color: '$mon.frequencyDeviation~change' } } })],
    ['gridkit.preferences', JSON.stringify({ theme: 'dark', tables: { model: { Bus: { columns: ['sim.Vr'] } } } })],
  ]);
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key),
    setItem: (key: string, value: string) => stored.set(key, value) });
  try {
    const preferences = createPreferences();
    expect(preferences.styles).toEqual({});
    expect(JSON.parse(stored.get('gridkit.renderer')!)).toEqual({ network, plot });
    expect(JSON.parse(stored.get('gridkit.preferences')!)).toEqual({ theme: 'dark' });
  } finally { vi.unstubAllGlobals(); }
});

it('drops stored plot settings with unqualified axis bounds', () => {
  for (const axis of ['xRange', 'yRange']) {
    const stored = { theme: 'dark', plot: { [axis]: [1, 2] } };
    const preferences = createPreferences(JSON.stringify(stored));
    expect(preferences.plot).toBeUndefined();
    expect(preferences.value.theme).toBe('dark');
  }
});

it('keeps valid preferences and drops the rest', () => {
  const stored = { theme: 'dark', networkGrid: false, pickRadius: 12, wheel: 'invalid', unknown: true,
    network: { theme: { vertex: { radius: 8 } } } };
  const preferences = createPreferences(JSON.stringify(stored));
  expect(preferences.value).toMatchObject({ theme: 'dark', networkGrid: false, pickRadius: 12, wheel: 'wheel' });
  const saved = JSON.parse(preferences.serialize());
  expect(saved).not.toHaveProperty('unknown');
  expect(saved.network).toEqual(stored.network);
  const restored = createPreferences(preferences.serialize());
  expect(restored.value.pickRadius).toBe(12);
  restored.reset('pickRadius');
  expect(restored.value.pickRadius).toBe(6);
  expect(() => restored.set('pickRadius', -1)).toThrow();
});

it('writes a theme\'s settings and styles over another\'s, each its own setting, and names it only while every one holds', () => {
  for (const theme of Object.values(networkThemes)) for (const [key, value] of Object.entries(theme.preferences))
    expect(preferenceFields[key as PreferenceKey].schema.parse(value)).toEqual(value);
  const preferences = createPreferences(JSON.stringify({ pickRadius: 12, flowSpacing: 40 }));
  expect(preferences.networkTheme).toBeUndefined();
  preferences.setTheme('Lightning');
  expect(preferences.networkTheme).toBe('Lightning');
  expect(preferences.value).toMatchObject({ ...networkThemes.Lightning.preferences, pickRadius: 12 });
  expect(preferences.styles).toEqual(networkThemes.Lightning.styles);
  preferences.set('flowSpacing', 120);
  expect(preferences.networkTheme).toBeUndefined();
  preferences.setTheme('Default');
  expect(preferences.networkTheme).toBe('Default');
  expect(preferences.value).toMatchObject({ flowSpacing: defaults.flowSpacing, sequentialPalette: 'viridis', pickRadius: 12 });
  expect(preferences.styles).toEqual({});
  preferences.setTheme('Lightning');
  preferences.setNetwork({ space: 'plane' });
  expect(preferences.ownsAppearance).toBe(true);
  preferences.reset(Object.keys(networkThemes.Lightning.preferences) as PreferenceKey[]);
  preferences.resetAppearance();
  expect(preferences.ownsAppearance).toBe(false);
  expect(preferences.networkTheme).toBe('Default');
  expect(preferences.network).toBeUndefined();
});

it('fills a map\'s land and lakes over the ocean at the scale of its coasts, unless the ocean is turned off or no map is drawn', () => {
  const layers = (stored: object) => geographyOf({ ...defaults, ...stored });
  // States and provinces at 1:50m by default: grids are regional, and their own lines are what a map is read against.
  expect(layers({}).map(layer => [layer.kind, layer.url.slice(layer.url.lastIndexOf('/') + 1)])).toEqual([
    ['land', 'ne_50m_land.geojson'], ['water', 'ne_50m_lakes.geojson'], ['lines', 'ne_50m_coastline.geojson'],
    ['lines', 'ne_50m_admin_0_boundary_lines_land.geojson'], ['lines', 'ne_50m_admin_1_states_provinces_lines.geojson']]);
  expect(layers({ geography: 'countries' }).slice(0, 2)).toEqual([{ url: expect.stringMatching(/ne_110m_land\.geojson$/), kind: 'land' },
    { url: expect.stringMatching(/ne_110m_lakes\.geojson$/), kind: 'water' }]);
  expect(layers({ networkOcean: false }).every(layer => layer.kind === 'lines')).toBe(true);
  expect(layers({ geography: 'none' })).toEqual([]);
  expect(layers({ geography: 'custom', geographyUrl: 'https://example.test/lines.geojson' }).map(layer => layer.kind)).toEqual(['land', 'water', 'lines']);
});

it('draws every bus class in one table and leaves device references native', () => {
  const value = parseCase(JSON.stringify({ ...fixture, buses: [fixture.buses[0], { ...fixture.buses[1], class: 'PQBus' }] }));
  const document = new CaseDocument(value), drawn = tables(document);
  expect(drawn.get('Bus')!.map(row => row.ref)).toEqual(document.rows('buses').map(row => row.ref));
  expect(drawn.get('Branch')!.map(row => row.ref)).toEqual([document.rows('devices')[0]!.ref]);
  expect([...drawn.keys()]).toEqual(['Bus', 'Signal', 'Branch', 'FutureDevice']);
  expect(document.fields({ collection: 'buses', class: 'PQBus' }).map(field => field.id)).toContain('params.kv');
  expect(document.export().devices[0]!.ports).toEqual({ bus1: 1, bus2: 2 });
});

it('filters classes without collisions and sorts native parameter columns numerically', () => {
  const document = new CaseDocument(parseCase(JSON.stringify(fixture)));
  const rows = entriesOf(document), of = modelColumns(document);
  expect(of({ collection: 'buses', class: 'Bus' }).some(column => column.key === 'params.kv')).toBe(true);
  const R = of({ collection: 'devices', class: 'Branch' }).find(column => column.key === 'params.R')!;
  const source = tableSource(rows.filter(row => row.class === 'Branch'), [R]);
  expect(source.window('', { column: 0, dir: 'asc' }, 0, 10)).toMatchObject({ rows: [{ label: 'line-1', cells: ['0.01'] }] });
  expect(classesOf([...rows, { ...rows[0]!, collection: 'devices' }]).filter(item => item.label === 'Bus')).toHaveLength(2);
});

it('updates Model table choices independently by class', () => {
  const preferences = createPreferences(JSON.stringify({ tables: { model: { '["buses","Bus"]': {
    columns: [{ key: 'name', width: 320, visible: true }], sort: { key: 'id', dir: 'desc' },
  } } } }));
  expect(preferences.modelTable.get('["buses","Bus"]').sort).toBeNull();
  preferences.modelTable.set('["buses","Bus"]', { sort: { key: 'mon.Vm', dir: 'asc' } });
  expect(preferences.modelTable.get('["buses","Bus"]').sort).toEqual({ key: 'mon.Vm', dir: 'asc' });
  const before = preferences.modelTable.get('["buses","Bus"]');
  preferences.modelTable.set('["buses","Bus"]', { widths: { id: 130 } });
  const resized = preferences.modelTable.get('["buses","Bus"]');
  expect(resized.columns).toBe(before.columns);
  expect(resized.sort).toBe(before.sort);
  expect(JSON.parse(preferences.serialize())).not.toHaveProperty('tables');
});

it('restores deployment defaults on reset and merges only matching native structures across scopes', () => {
  const site = rendererSchema.parse({ budget: { bytes: 123456 }, results: { packetBytes: 64 }, preferences: { pickRadius: 9 },
    network: { space: { earth: { daylight: 100, grid: 'lines' } }, camera: { pitch: 20 }, controls: { gestures: { wheel: 'pan' } } },
    plot: { follow: 'trail', x: { precision: 3 }, yRange: { time: [0, 10] } } });
  const browser = createPreferences('{}', site);
  browser.set('pickRadius', 12);
  expect(browser.value.pickRadius).toBe(12);
  expect(browser.modified('pickRadius')).toBe(true);
  browser.reset('pickRadius');
  expect(browser.value.pickRadius).toBe(9);
  // A setting set back to its default, or stored at it, is nothing to reset.
  browser.set('pickRadius', 12);
  browser.set('pickRadius', 9);
  expect(browser.modified('pickRadius')).toBe(false);
  expect(JSON.parse(browser.serialize())).not.toHaveProperty('pickRadius');
  expect(createPreferences(JSON.stringify({ pickRadius: 9 }), site).modified('pickRadius')).toBe(false);
  expect(resultPolicy(site)).toEqual({ ...defaultResultPolicy, packetBytes: 64 });
  browser.setNetwork({ space: { earth: { grid: 'dots' } }, camera: { zoom: 2 },
    controls: { gestures: { slide: 'tilt' } } });
  browser.setPlot({ x: { unit: ' s' }, yRange: null, width: 4 });
  expect(resolveMappings([], browser.appearance, () => [])).toMatchObject({ camera: { pitch: 20, zoom: 2 }, space: { earth: { daylight: 100, grid: 'dots' } },
    controls: { gestures: { wheel: 'pan', slide: 'tilt' } } });
  const effective = monitorOptions(site.plot, browser.plot);
  expect(effective).toMatchObject({ follow: 'trail', x: { precision: 3, unit: ' s' }, yRange: null, width: 4 });
  const invalid = { follow: 'orbit', width: 3 };
  expect(monitorOptions(site.plot, invalid)).toMatchObject({ follow: 'trail', width: 3 });
  expect(monitorIssue(invalid)).toContain('plot.follow');
  expect(rendererSchema.safeParse({ results: { packetBytes: 16 } }).success).toBe(false);
});
