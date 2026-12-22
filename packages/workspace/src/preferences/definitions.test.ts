import { testDocument } from '../../../formats/test/inputs.js';
import { caseReader } from 'formats';
import { parseCase } from '../../test/cases.js';
import { expect, it, vi } from 'vitest';
import { entriesOf } from '../domain/entries.js';
import { classesOf, tableSource } from '../table/rows.js';
import { modelColumns } from '../table/columns.js';
import { tableCounts } from '../domain/data.js';
import { resolveMappings } from '../network/options.js';
import { createPreferences } from './state.svelte.js';
import { testHost } from '../../test/host.js';
import { monitorOptions, rendererSchema, resultPolicy } from './renderer.js';
import { defaultResultPolicy } from '../results/result-policy.js';
import { defaults, preferenceFields, type PreferenceKey } from './definitions.js';
import { networkThemes } from './themes.js';
import fixture from '../../../formats/test/small.case.json';

it('keeps preference drafts local until Apply and saves appearance on Apply', () => {
  const host = testHost(), save = vi.spyOn(host.storage, 'setItem');
  const preferences = createPreferences(host);
  const draft = createPreferences(host, preferences.serialize());
  draft.set('theme', 'dark');
  draft.setNetwork({ ease: 2 });
  expect(save).not.toHaveBeenCalled();
  expect(preferences.value.theme).toBe('system');
  preferences.apply(draft.serialize());
  expect(save).toHaveBeenCalledTimes(2);
  const restored = createPreferences(host);
  expect(restored.value.theme).toBe('dark');
  expect(restored.network).toEqual(draft.network);
  expect(JSON.parse(host.storage.getItem('gridkit.renderer')!)).not.toHaveProperty('mappings');
});

it('drops a saved plot its schema cannot read, keeps one it can as saved, and keeps the rest', () => {
  for (const plot of [{ yRange: [1, 2] }, { axisTitles: false }, { follow: 'orbit', width: 3 }]) {
    const preferences = createPreferences(testHost(), JSON.stringify({ theme: 'dark', network: { ease: 2 }, plot }));
    expect(preferences.plot).toBeUndefined();
    expect(preferences.network).toEqual({ ease: 2 });
    expect(preferences.value.theme).toBe('dark');
  }
  const plot = { width: 2, follow: 'page' };
  expect(createPreferences(testHost(), JSON.stringify({ plot })).plot).toEqual(plot);
});

it('keeps editable monitor curves and rejects invalid positions and categorical sample colors', () => {
  const curve = { domain: 'all', interpolation: 'pchip', center: 0, anchors: [[0, 1], [0.3, 0], [1, 1]] };
  const read = (colormap: unknown, mapping = curve) => createPreferences(testHost(), JSON.stringify({
    plot: { colors: { time: { colormap, curve: mapping } } },
  })).plot;
  expect(read('plasma')).toEqual({ colors: { time: { colormap: 'plasma', curve } } });
  expect(read({ kind: 'diverging' })).toBeDefined();
  expect(read('plasma', { ...curve, anchors: [[0, 0], [0.5, 0.8]] })).toBeUndefined();
  expect(read('plasma', { ...curve, anchors: [[0, 0], [0, 1], [1, 0]] })).toBeUndefined();
  expect(read({ kind: 'categorical', colors: ['#eee'] })).toBeUndefined();
});

it('keeps valid preferences and drops the rest', () => {
  const stored = { theme: 'dark', networkGrid: false, pickRadius: 12, wheel: 'invalid', unknown: true,
    network: { theme: { vertex: { radius: 8 } } } };
  const preferences = createPreferences(testHost(), JSON.stringify(stored));
  expect(preferences.value).toMatchObject({ theme: 'dark', networkGrid: false, pickRadius: 12, wheel: 'wheel' });
  const saved = JSON.parse(preferences.serialize());
  expect(saved).not.toHaveProperty('unknown');
  expect(saved.network).toEqual(stored.network);
  const restored = createPreferences(testHost(), preferences.serialize());
  expect(restored.value.pickRadius).toBe(12);
  restored.reset('pickRadius');
  expect(restored.value.pickRadius).toBe(6);
  expect(() => restored.set('pickRadius', -1)).toThrow();
});

it('writes a theme\'s settings and styles over another\'s, each its own setting, and names it only while every one holds', () => {
  for (const theme of Object.values(networkThemes)) for (const [key, value] of Object.entries(theme.preferences))
    expect(preferenceFields[key as PreferenceKey].schema.parse(value)).toEqual(value);
  const preferences = createPreferences(testHost(), JSON.stringify({ pickRadius: 12, flowSpacing: 40 }));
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

it('draws every bus class in one table and leaves device references native', () => {
  const value = parseCase(JSON.stringify({ ...fixture, buses: [fixture.buses[0], { ...fixture.buses[1], class: 'PQBus' }] }));
  const document = testDocument(caseReader.network, value);
  expect(tableCounts(document).get('Bus')).toBe(2);
  expect(tableCounts(document).get('Branch')).toBe(1);
  expect(document.fields({ collection: 'buses', class: 'PQBus' }).map(field => field.id)).toContain('params.kv');
  expect(Object.fromEntries(Object.entries(document.rows('devices')[0]!.value.ports).map(([key, port]) => [key, document.number(port)]))).toEqual({ bus1: 1, bus2: 2 });
});

it('filters classes without collisions and sorts native parameter columns numerically', () => {
  const document = testDocument(caseReader.network, parseCase(JSON.stringify(fixture)));
  const rows = entriesOf(document), of = modelColumns(document);
  expect(of({ collection: 'buses', class: 'Bus' }).some(column => column.key === 'params.kv')).toBe(true);
  const R = of({ collection: 'devices', class: 'Branch' }).find(column => column.key === 'params.R')!;
  const source = tableSource(rows.filter(row => row.class === 'Branch'), [R]);
  expect(source.window('', { column: 0, dir: 'asc' }, 0, 10)).toMatchObject({ rows: [{ label: 'line-1', cells: ['0.01'] }] });
  expect(classesOf([...rows, { ...rows[0]!, collection: 'devices' }]).filter(item => item.label === 'Bus')).toHaveLength(2);
});

it('updates Model table choices independently by class', () => {
  const preferences = createPreferences(testHost(), JSON.stringify({ tables: { model: { '["buses","Bus"]': {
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

it('keeps display and baseline preferences independent across deployment and browser settings', () => {
  const site = rendererSchema.parse({ plot: { display: 'auto', fillToZero: true } });
  const browser = createPreferences(testHost(), '{}', site);
  browser.setPlot({ display: 'range' });
  const restored = createPreferences(testHost(), browser.serialize(), site);
  expect(monitorOptions(site.plot, restored.plot)).toMatchObject({ display: 'range', fillToZero: true });
  restored.setPlot(undefined);
  expect(monitorOptions(site.plot, restored.plot)).toMatchObject({ display: 'auto', fillToZero: true });
});

it('restores deployment defaults on reset and merges only matching native structures across scopes', () => {
  const site = rendererSchema.parse({ budget: { bytes: 123456 }, results: { packetBytes: 64 }, preferences: { pickRadius: 9 },
    network: { space: { earth: { daylight: 100, grid: 'lines' } }, camera: { pitch: 20 }, controls: { gestures: { wheel: 'pan' } } },
    plot: { follow: 'trail', x: { precision: 3 }, yRange: { time: [0, 10] } } });
  const browser = createPreferences(testHost(), '{}', site);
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
  expect(createPreferences(testHost(), JSON.stringify({ pickRadius: 9 }), site).modified('pickRadius')).toBe(false);
  expect(resultPolicy(site)).toEqual({ ...defaultResultPolicy, packetBytes: 64 });
  browser.setNetwork({ space: { earth: { grid: 'dots' } }, camera: { zoom: 2 },
    controls: { gestures: { slide: 'tilt' } } });
  browser.setPlot({ x: { unit: ' s' }, yRange: null, width: 4 });
  expect(resolveMappings([], browser.appearance, () => [])).toMatchObject({ camera: { pitch: 20, zoom: 2 }, space: { earth: { daylight: 100, grid: 'dots' } },
    controls: { gestures: { wheel: 'pan', slide: 'tilt' } } });
  const effective = monitorOptions(site.plot, browser.plot);
  expect(effective).toMatchObject({ follow: 'trail', x: { precision: 3, unit: ' s' }, yRange: null, width: 4 });
  expect(rendererSchema.safeParse({ results: { packetBytes: 16 } }).success).toBe(false);
});
