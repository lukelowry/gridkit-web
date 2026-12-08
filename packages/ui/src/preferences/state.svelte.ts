import * as z from 'zod';
import { MediaQuery } from 'svelte/reactivity';
import {
  preferenceFields, preferenceKeys, defaults, tableSchema,
  type Preferences, type PreferenceKey,
} from './definitions.js';
import { record } from '@gridkit/library';
import { TableSettings } from '../table/settings.svelte.js';
import { changedStyle, type MarkOptions } from '../mappings/resolve.js';

import { sitePreferences, type RendererSettings } from './renderer.js';
import { networkThemes, type NetworkTheme, type NetworkThemeName } from './themes.js';

const themes: Readonly<Record<string, NetworkTheme>> = networkThemes;
/** What any theme writes: settings, and styles by mark and path. Choosing one clears all of it first, so none of another lingers. */
const themed = new Set(Object.values(themes).flatMap(theme => Object.keys(theme.preferences)));
const themedStyles = [...new Set(Object.values(themes).flatMap(theme =>
  Object.entries(theme.styles).flatMap(([mark, paths]) => Object.keys(paths).map(path => JSON.stringify([mark, path])))))]
  .map(pair => JSON.parse(pair) as [mark: string, path: string]);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const uiKey = 'gridkit.preferences', rendererKey = 'gridkit.renderer';
const rendererField = (key: string) => ['styles', 'network', 'plot'].includes(key) || key === 'frameRate' ||
  ['network', 'interaction'].includes(preferenceFields[key as PreferenceKey]?.category);
/** Drop obsolete field-bearing settings as a unit, including when settings are imported. */
function discardOldFields(settings: Record<string, unknown>) {
  const plot = record(settings.plot);
  let discarded = !!plot && ('timeRange' in plot || 'valueRange' in plot || Array.isArray(plot.xRange) || Array.isArray(plot.yRange));
  if (discarded) delete settings.plot;
  for (const key of ['styles', 'network', 'tables']) {
    if (settings[key] && /"\$?(?:sim\.|mon\.(?:busFrequency|frequencyDeviation)(?=["~]))/.test(JSON.stringify(settings[key]))) {
      delete settings[key];
      discarded = true;
    }
  }
  return discarded;
}
function stored(key: string) {
  try {
    const value = record(JSON.parse(localStorage.getItem(key) ?? '{}')) ?? {};
    if (key === rendererKey && Object.hasOwn(value, 'mappings')) {
      localStorage.removeItem(key);
      return {};
    }
    let discarded = discardOldFields(value);
    const tables = record(value.tables);
    if (key === uiKey && tables && Object.hasOwn(tables, 'state')) {
      delete tables.state;
      discarded = true;
    }
    if (discarded) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* The discarded settings stay inactive. */ }
    }
    return value;
  } catch { return {}; }
}
function parse(text: string) {
  let stored: Record<string, unknown> = {};
  try { stored = record(JSON.parse(text)) ?? {}; } catch { /* Use defaults. */ }
  discardOldFields(stored);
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
  const styles = records(z.record(z.string(), z.json()), stored.styles);
  const network = record(stored.network), plot = record(stored.plot);
  const model = records(tableSchema, record(stored.tables)?.model);
  return { value, styles, network, plot, model };
}

export function createPreferences(snapshot?: string, deployment: RendererSettings = {}) {
  const text = snapshot ?? JSON.stringify({
    ...Object.fromEntries(Object.entries(stored(uiKey)).filter(([key]) => !rendererField(key))),
    ...Object.fromEntries(Object.entries(stored(rendererKey)).filter(([key]) => rendererField(key))),
  });
  let site = $state.raw(deployment), siteIssue = $state('');
  const initial = parse(text);
  let overrides = $state.raw(initial.value);
  const fallback = $derived({ ...defaults, ...sitePreferences(site) } as Preferences);
  const value = $derived({ ...fallback, ...overrides } as Preferences);
  let styles = $state.raw<MarkOptions>(initial.styles);
  let network = $state.raw(initial.network), plot = $state.raw(initial.plot);
  const modelTable = new TableSettings(initial.model, () => save());
  let issue = $state('');
  const dark = new MediaQuery('(prefers-color-scheme: dark)');
  const reduce = new MediaQuery('(prefers-reduced-motion: reduce)');
  const contrast = new MediaQuery('(prefers-contrast: more)'), forced = new MediaQuery('(forced-colors: active)');
  const appearance = $derived({ site: site.network, browser: network, styles });
  const serialize = () => JSON.stringify({ ...overrides, styles, network, plot });
  const partition = () => {
    const values = Object.entries(overrides);
    return {
      [uiKey]: JSON.stringify({ ...Object.fromEntries(values.filter(([key]) => !rendererField(key))), tables: { model: modelTable.classes } }),
      [rendererKey]: JSON.stringify({ ...Object.fromEntries(values.filter(([key]) => rendererField(key))), styles, network, plot }),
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
    /** Whether `key` holds anything but its default. */
    modified(key: PreferenceKey) { return Object.hasOwn(overrides, key) && !same(overrides[key], fallback[key]); },
    /** Sets `key` to `next`; set back to its default, the browser holds none of its own. */
    set(key: PreferenceKey, next: unknown) {
      const parsed = preferenceFields[key].schema.parse(next), rest = { ...overrides };
      delete rest[key];
      overrides = same(parsed, fallback[key]) ? rest : { ...rest, [key]: parsed };
      save();
    },
    reset(keys: PreferenceKey | readonly PreferenceKey[]) {
      const list = typeof keys === 'string' ? [keys] : keys;
      const next = { ...overrides };
      for (const key of list) delete next[key];
      overrides = next;
      save();
    },
    get appearance() { return appearance; },
    /** The theme whose every setting and style holds, if one does: changing any of them leaves none. */
    get networkTheme() {
      return (Object.keys(themes) as NetworkThemeName[]).find(name => {
        const theme = themes[name]!, own = theme.preferences as Record<string, unknown>;
        return [...themed].every(key => same(value[key as PreferenceKey], Object.hasOwn(own, key) ? own[key] : fallback[key as PreferenceKey]))
          && themedStyles.every(([mark, path]) => same(styles[mark]?.[path], theme.styles[mark]?.[path])
            && !Object.keys(styles[mark] ?? {}).some(key => key.startsWith(path + '.')));
      });
    },
    setTheme(name: NetworkThemeName) {
      const theme = themes[name]!;
      overrides = { ...Object.fromEntries(Object.entries(overrides).filter(([key]) => !themed.has(key))), ...theme.preferences };
      styles = themedStyles.reduce((next, [mark, path]) => changedStyle(next, mark, path, undefined), styles);
      for (const [mark, paths] of Object.entries(theme.styles))
        for (const [path, node] of Object.entries(paths)) styles = changedStyle(styles, mark, path, node);
      save();
    },
    get styles() { return styles; },
    setStyle(mark: string, path: string, node: unknown) { styles = changedStyle(styles, mark, path, node); save(); },
    get network() { return network; },
    setNetwork(next: unknown) { network = record(next); save(); },
    /** Whether the browser keeps network options or mark styles of its own over the site's. */
    get ownsAppearance() { return Object.keys(styles).length > 0 || JSON.stringify(network ?? {}) !== '{}'; },
    /** Drops the browser's own network options and mark styles, leaving the site's. */
    resetAppearance() { styles = {}; network = undefined; save(); },
    get plot() { return plot; },
    setPlot(next: unknown) { plot = record(next); save(); },
    modelTable,
  };
}
export type PreferencesState = ReturnType<typeof createPreferences>;
