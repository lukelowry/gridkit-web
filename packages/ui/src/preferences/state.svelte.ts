import * as z from 'zod';
import { MediaQuery } from 'svelte/reactivity';
import {
  preferenceFields, preferenceKeys, defaults, defaultTable, tableNames, tableSchema,
  type Preferences, type PreferenceKey, type TableName, type TablePreferences,
} from './definitions.js';
import { record } from '@gridkit/library';
import { optionValue } from '../domain/views.js';
import type { MarkOptions } from '../mappings/resolve.js';

import { sitePreferences, type RendererSettings } from './renderer.js';
import { networkThemes, type NetworkTheme, type NetworkThemeName } from './themes.js';

const themes: Readonly<Record<string, NetworkTheme>> = networkThemes;
/** What any theme writes: settings, and styles by mark and path. Choosing one clears all of it first, so none of another lingers. */
const themed = new Set(Object.values(themes).flatMap(theme => Object.keys(theme.preferences)));
const themedStyles = [...new Set(Object.values(themes).flatMap(theme =>
  Object.entries(theme.styles).flatMap(([mark, paths]) => Object.keys(paths).map(path => JSON.stringify([mark, path])))))]
  .map(pair => JSON.parse(pair) as [mark: string, path: string]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Each table's column choices, by class. */
type Tables = Readonly<Record<TableName, Readonly<Record<string, TablePreferences>>>>;
const tableChanges = tableSchema.partial();
const uiKey = 'gridkit.preferences', rendererKey = 'gridkit.renderer';
const rendererField = (key: string) => ['mappings', 'styles', 'network', 'plot'].includes(key) || key === 'frameRate' ||
  ['network', 'interaction'].includes(preferenceFields[key as PreferenceKey]?.category);
function stored(key: string) {
  try { return record(JSON.parse(localStorage.getItem(key) ?? '{}')) ?? {}; } catch { return {}; }
}
function parse(text: string) {
  let stored: Record<string, unknown> = {};
  try { stored = record(JSON.parse(text)) ?? {}; } catch { /* Use defaults. */ }
  const value = Object.fromEntries(preferenceKeys.flatMap(key => {
    if (!Object.hasOwn(stored, key)) return [];
    const read = preferenceFields[key].schema.safeParse(stored[key]);
    return read.success ? [[key, read.data]] : [];
  })) as Partial<Preferences>;
  function records<T>(schema: z.ZodType<T>, input: unknown): Record<string, T> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    return Object.fromEntries(Object.entries(input).flatMap(([key, item]) => {
      const result = schema.safeParse(item);
      return result.success ? [[key, result.data]] : [];
    }));
  }
  const mappings = records(z.record(z.string(), z.json()), stored.mappings);
  const styles = records(z.record(z.string(), z.json()), stored.styles);
  const network = record(stored.network), plot = record(stored.plot);
  const tables = Object.fromEntries(tableNames.map(name => [name, records(tableSchema, record(stored.tables)?.[name])])) as Tables;
  return { value, mappings, styles, network, plot, tables };
}

function changedOption(before: MarkOptions, mark: string, path: string, node: unknown): MarkOptions {
  const options = { ...before[mark] };
  if (node === undefined) delete options[path];
  else options[path] = optionValue(path, node);
  const next = { ...before };
  if (Object.keys(options).length) next[mark] = options;
  else delete next[mark];
  return next;
}

export function createPreferences(snapshot?: string, deployment: RendererSettings = {}) {
  const text = snapshot ?? JSON.stringify({
    ...Object.fromEntries(Object.entries(stored(uiKey)).filter(([key]) => !rendererField(key))),
    ...Object.fromEntries(Object.entries(stored(rendererKey)).filter(([key]) => rendererField(key))),
  });
  let site = $state.raw(deployment), siteIssue = $state('');
  const initial = parse(text);
  let overrides = $state.raw(initial.value);
  const value = $derived({ ...defaults, ...sitePreferences(site), ...overrides } as Preferences);
  let mappings = $state.raw<MarkOptions>(initial.mappings);
  let styles = $state.raw<MarkOptions>(initial.styles);
  let network = $state.raw(initial.network), plot = $state.raw(initial.plot);
  let tables = $state.raw(initial.tables);
  let issue = $state('');
  const dark = new MediaQuery('(prefers-color-scheme: dark)');
  const reduce = new MediaQuery('(prefers-reduced-motion: reduce)');
  const contrast = new MediaQuery('(prefers-contrast: more)'), forced = new MediaQuery('(forced-colors: active)');
  const networkLayers = $derived({ site: site.network, browser: network, styles, mappings });
  const serialize = () => JSON.stringify({ ...overrides, styles, network, plot });
  const partition = () => {
    const values = Object.entries(overrides);
    return {
      [uiKey]: JSON.stringify({ ...Object.fromEntries(values.filter(([key]) => !rendererField(key))), tables }),
      [rendererKey]: JSON.stringify({ ...Object.fromEntries(values.filter(([key]) => rendererField(key))), styles, network, plot, mappings }),
    };
  };
  const saved: Record<string, string> = partition();
  function save() {
    if (snapshot !== undefined) return;
    try {
      for (const [key, content] of Object.entries(partition())) {
        if (saved[key] !== content) { localStorage.setItem(key, content); saved[key] = content; }
      }
      issue = '';
    }
    catch { issue = 'Preferences apply now but could not be saved in this browser.'; }
  }
  return {
    serialize,
    get site() { return site; },
    configure(settings: RendererSettings) { site = settings; siteIssue = ''; },
    reportSiteIssue(text: string) { siteIssue = text; },
    apply(text: string) {
      const next = parse(text);
      overrides = next.value; styles = next.styles; network = next.network; plot = next.plot;
      save();
    },
    get value() { return value; },
    get issue() { return issue || siteIssue; },
    get theme() { return value.theme === 'system' ? (dark.current ? 'dark' : 'light') : value.theme; },
    get motion() { return value.motion === 'reduce' || reduce.current ? 'reduce' as const : 'full' as const; },
    get contrast() { return value.contrast === 'high' || contrast.current || forced.current ? 'high' : 'normal'; },
    get(key: PreferenceKey) { return value[key]; },
    modified(key: PreferenceKey) { return Object.hasOwn(overrides, key); },
    set(key: PreferenceKey, next: unknown) {
      overrides = { ...overrides, [key]: preferenceFields[key].schema.parse(next) };
      save();
    },
    reset(keys: PreferenceKey | readonly PreferenceKey[]) {
      const list = typeof keys === 'string' ? [keys] : keys;
      const next = { ...overrides };
      for (const key of list) delete next[key];
      overrides = next;
      save();
    },
    get networkLayers() { return networkLayers; },
    /** The theme whose every setting and style holds, if one does: changing any of them leaves none. */
    get networkTheme() {
      return (Object.keys(themes) as NetworkThemeName[]).find(name => {
        const theme = themes[name]!, own = theme.preferences as Record<string, unknown>;
        return [...themed].every(key => same(overrides[key as PreferenceKey], own[key]))
          && themedStyles.every(([mark, path]) => same(styles[mark]?.[path], theme.styles[mark]?.[path]));
      });
    },
    setTheme(name: NetworkThemeName) {
      const theme = themes[name]!;
      overrides = { ...Object.fromEntries(Object.entries(overrides).filter(([key]) => !themed.has(key))), ...theme.preferences };
      styles = themedStyles.reduce((next, [mark, path]) => changedOption(next, mark, path, undefined), styles);
      for (const [mark, paths] of Object.entries(theme.styles))
        for (const [path, node] of Object.entries(paths)) styles = changedOption(styles, mark, path, node);
      save();
    },
    get styles() { return styles; },
    setStyle(mark: string, path: string, node: unknown) { styles = changedOption(styles, mark, path, node); save(); },
    get network() { return network; },
    setNetwork(next: unknown) { network = record(next); save(); },
    get plot() { return plot; },
    setPlot(next: unknown) { plot = record(next); save(); },
    setMapping(mark: string, path: string, node: unknown) { mappings = changedOption(mappings, mark, path, node); save(); },
    resetMappings() { mappings = {}; save(); },
    table(name: TableName, key: string): TablePreferences { return tables[name][key] ?? defaultTable; },
    setTable(name: TableName, key: string, next: Partial<TablePreferences>) {
      const updated = { ...(tables[name][key] ?? defaultTable), ...tableChanges.parse(next) };
      tables = { ...tables, [name]: { ...tables[name], [key]: updated } };
      save();
    },
  };
}
export type PreferencesState = ReturnType<typeof createPreferences>;
