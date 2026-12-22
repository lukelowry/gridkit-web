import * as z from 'zod';
import {
  preferenceFields, preferenceKeys, defaults, tableSchema,
  type Preferences, type PreferenceKey,
} from './definitions.js';
import { record, type CaseDocument } from 'formats';
import { TableSettings } from '../table/settings.svelte.js';
import { defaultMarks, mergeSpace, type MarkDefinition } from '../network/marks.js';
import { resolveMappings, styleEditor, changedStyle, type MarkOptions } from '../network/options.js';

import { monitorSchema, networkSchema } from './view-schemas.js';
import { sitePreferences, type RendererSettings } from './renderer.js';
import { networkThemes, type NetworkTheme, type NetworkThemeName } from './themes.js';
import type { Host } from '../workspace.svelte.js';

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
function stored(storage: Host['storage'], key: string) {
  try { return record(JSON.parse(storage.getItem(key) ?? '{}')) ?? {}; } catch { return {}; }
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
  const styles = records(z.record(z.string(), z.json()), stored.styles);
  // Network options report what they cannot read as the network resolves them; a plot its schema cannot read is dropped whole, as
  // it was saved or not at all.
  const network = record(stored.network), plot = monitorSchema.safeParse(stored.plot).success ? record(stored.plot) : undefined;
  const model = records(tableSchema, record(stored.tables)?.model);
  return { value, styles, network, plot, model };
}

/** The preferences the page's browser keeps, or those of `snapshot`: a draft, which nothing keeps. */
export function createPreferences({ storage, media }: Pick<Host, 'storage' | 'media'>, snapshot?: string, deployment: RendererSettings = {}) {
  const text = snapshot ?? JSON.stringify({
    ...Object.fromEntries(Object.entries(stored(storage, uiKey)).filter(([key]) => !rendererField(key))),
    ...Object.fromEntries(Object.entries(stored(storage, rendererKey)).filter(([key]) => rendererField(key))),
  });
  let site = $state.raw(deployment), siteIssue = $state('');
  const initial = parse(text);
  let overrides = $state.raw(initial.value);
  let styles = $state.raw<MarkOptions>(initial.styles);
  let network = $state.raw(initial.network), plot = $state.raw(initial.plot);
  const space = $derived(mergeSpace(site.network?.space, networkSchema.shape.space.safeParse(network?.space).data));
  // A native view can set the projection and pitch without naming a preference.
  const fallback = $derived.by(() => {
    const pitch = networkSchema.shape.camera.safeParse(network?.camera).data?.pitch ?? site.network?.camera?.pitch;
    const globe = record(record(space)?.earth)?.projection === 'globe';
    return { ...defaults, defaultProjection: globe ? 'globe' : pitch ? 'tilt' : 'flat', ...sitePreferences(site) } as Preferences;
  });
  const value = $derived({ ...fallback, ...overrides } as Preferences);
  const modelTable = new TableSettings(initial.model, () => save());
  let issue = $state('');
  const dark = media('(prefers-color-scheme: dark)'), reduce = media('(prefers-reduced-motion: reduce)');
  const contrast = media('(prefers-contrast: more)'), forced = media('(forced-colors: active)');
  const appearance = $derived({ site: site.network, browser: network, styles });
  // In the settings' own order, so the same settings set in another order read the same.
  const serialize = () => JSON.stringify({ ...Object.fromEntries(preferenceKeys.flatMap(key => Object.hasOwn(overrides, key) ? [[key, overrides[key]]] : [])),
    styles, network, plot });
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
        if (saved[key] !== content) { storage.setItem(key, content); saved[key] = content; }
      }
      issue = '';
    }
    catch { issue = 'Settings applied but could not be saved.'; }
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
    siteMarks(document: CaseDocument) {
      return resolveMappings(defaultMarks(), { site: site.network }, target => document.fields(target)).marks;
    },
    editor(mark: MarkDefinition) {
      return styleEditor(mark, styles, (path, value) => { styles = changedStyle(styles, mark.id, path, value); save(); });
    },
    resetStyles(mark: string) {
      const next = { ...styles };
      delete next[mark];
      styles = next;
      save();
    },
    get space() { return space; },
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
