import { expect, it, vi } from 'vitest';
import { CaseDocument, parseCase } from '@gridkit/library';
import { entriesOf } from '../domain/entries.js';
import { classesOf, tableSource } from '../table/rows.js';
import { modelColumns } from '../table/columns.js';
import { tables } from '../rendering/data.js';
import { resolveMappings } from '../mappings/resolve.js';
import { createPreferences } from './state.svelte.js';
import { gpuPolicy, monitorIssue, monitorOptions, rendererSchema } from './renderer.js';
import { defaults, geographyOf } from './definitions.js';
import fixture from '../../../library/test/small.case.json';

it('keeps preference drafts local until Apply and persists mappings once', () => {
  const stored = new Map<string, string>();
  const save = vi.fn((key: string, value: string) => stored.set(key, value));
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: save });
  try {
    const preferences = createPreferences();
    const draft = createPreferences(preferences.serialize());
    draft.set('theme', 'dark');
    draft.setMappings({ network: { ease: 2 } });
    expect(save).not.toHaveBeenCalled();
    expect(preferences.value.theme).toBe('system');
    expect(preferences.ownMappings).toEqual({});
    preferences.apply(draft.serialize());
    expect(save).toHaveBeenCalledTimes(2);
    const restored = createPreferences();
    expect(restored.value.theme).toBe('dark');
    expect(restored.ownMappings).toEqual(draft.ownMappings);
  } finally { vi.unstubAllGlobals(); }
});

it('keeps valid preferences and drops the rest', () => {
  const stored = { theme: 'dark', networkGrid: false, pickRadius: 12, wheel: 'invalid', unknown: true,
    mappings: { network: { theme: { vertex: { radius: 8 } } } } };
  const preferences = createPreferences(JSON.stringify(stored));
  expect(preferences.value).toMatchObject({ theme: 'dark', networkGrid: false, pickRadius: 12, wheel: 'wheel' });
  const saved = JSON.parse(preferences.serialize());
  expect(saved).not.toHaveProperty('unknown');
  expect(saved.mappings).toEqual(stored.mappings);
  const restored = createPreferences(preferences.serialize());
  expect(restored.value.pickRadius).toBe(12);
  restored.reset('pickRadius');
  expect(restored.value.pickRadius).toBe(6);
  expect(() => restored.set('pickRadius', -1)).toThrow();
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
  expect([...drawn.keys()]).toEqual(['Bus', 'Signal', 'Branch']);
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

it('keeps each table\'s columns by its name, then class', () => {
  const preferences = createPreferences(JSON.stringify({ tables: { model: { '["buses","Bus"]': {
    columns: [{ key: 'name', width: 320, visible: true }], sort: { key: 'id', dir: 'desc' },
  } } } }));
  expect(preferences.table('model', '["buses","Bus"]').sort).toBeNull();
  preferences.setTable('state', '["buses","Bus"]', { sort: { key: 'simulation.Vm', dir: 'asc' } });
  expect(preferences.table('state', '["buses","Bus"]').sort).toEqual({ key: 'simulation.Vm', dir: 'asc' });
  const before = preferences.table('state', '["buses","Bus"]');
  preferences.setTable('state', '["buses","Bus"]', { widths: { id: 130 } });
  const resized = preferences.table('state', '["buses","Bus"]');
  expect(resized.columns).toBe(before.columns);
  expect(resized.sort).toBe(before.sort);
  expect(JSON.parse(preferences.serialize()).tables).toEqual({ model: {},
    state: { '["buses","Bus"]': { columns: [], widths: { id: 130 }, sort: { key: 'simulation.Vm', dir: 'asc' } } } });
});

it('restores deployment defaults on reset and merges only matching native structures across scopes', () => {
  const site = rendererSchema.parse({ budget: { bytes: 123456 }, results: { packetBytes: 64 },
    network: { space: { earth: { daylight: 100, grid: 'lines' } }, camera: { pitch: 20 }, controls: { gestures: { wheel: 'pan' } } },
    plot: { follow: 'trail', x: { precision: 3, label: 'Time' }, valueRange: [0, 10] } });
  const browser = createPreferences('{}', site);
  browser.set('gpuBytes', 90000);
  expect(gpuPolicy(browser.value)).toEqual({ bytes: 90000 });
  browser.reset('gpuBytes');
  expect(gpuPolicy(browser.value)).toEqual({ bytes: 123456 });
  expect(browser.value.packetBytes).toBe(64);
  browser.setMappings({ network: { space: { earth: { grid: 'dots' } }, camera: { zoom: 2 },
    controls: { gestures: { slide: 'tilt' } } }, plot: { x: { label: 'Seconds' } } });
  expect(resolveMappings([], browser.networkLayers, () => [])).toMatchObject({ camera: { pitch: 20, zoom: 2 }, space: { earth: { daylight: 100, grid: 'dots' } },
    controls: { gestures: { wheel: 'pan', slide: 'tilt' } } });
  const effective = monitorOptions(site.plot, browser.ownMappings.plot, { valueRange: null, width: 4 });
  expect(effective).toMatchObject({ follow: 'trail', x: { precision: 3, label: 'Seconds' }, valueRange: null, width: 4 });
  const invalid = { follow: 'orbit', width: 3 };
  expect(monitorOptions(site.plot, invalid)).toMatchObject({ follow: 'trail', width: 3 });
  expect(monitorIssue(invalid)).toContain('plot.follow');
  expect(rendererSchema.safeParse({ results: { packetBytes: 16 } }).success).toBe(false);
});

it('exports current case overrides independently of browser and site defaults', () => {
  const original = { network: { theme: { background: '#123456' } }, plot: { follow: 'center' } };
  const doc = new CaseDocument(parseCase(JSON.stringify({ ...fixture, $ui: { author: 'kept', views: original } })));
  const edited = { ...original, plot: { follow: 'page', width: 2 } };
  expect(doc.export(edited).$ui).toEqual({ author: 'kept', views: edited });
  expect(Object.isFrozen(edited.plot)).toBe(false);
  expect(doc.export().$ui).toEqual({ author: 'kept', views: original });
  expect(new CaseDocument(parseCase(JSON.stringify(doc.export(edited)))).views).toEqual(edited);
});
