import { sampledName } from '../domain/signals.js';
import type { Scene, Theme } from 'latkit';
import { equal, record, type ElementTarget, type FieldInfo } from '@gridkit/library';
import { optionValue, optionIssue, mergeControls, mergeSpace, mergeTheme, readMark, sameMark, type MarkDefinition, type Diagnostic, type ViewConfig } from './marks.js';
import { networkSchema } from '../preferences/view-schemas.js';
import { optionReads } from './expressions.js';
import { numericConstraint, numericIssue } from './numeric.js';
import { measureOf } from '../domain/measure.js';

/** Mark options keyed by mark ID and property path. */
export type MarkOptions = Readonly<Record<string, Readonly<Record<string, unknown>>>>;
export interface NetworkLayers { readonly site?: unknown; readonly browser?: unknown; readonly styles?: MarkOptions; readonly mappings?: MarkOptions }

export function changedOption(before: MarkOptions, mark: string, path: string, node: unknown): MarkOptions {
  const options = { ...before[mark] };
  if (node === undefined) delete options[path];
  else options[path] = optionValue(path, node);
  const next = { ...before };
  if (Object.keys(options).length) next[mark] = options;
  else delete next[mark];
  return next;
}

/** A whole style replaces edits below that path, such as the index of a replaced symbol. */
export function changedStyle(before: MarkOptions, mark: string, path: string, node: unknown): MarkOptions {
  const own = Object.fromEntries(Object.entries(before[mark] ?? {}).filter(([key]) => !key.startsWith(path + '.')));
  return changedOption({ ...before, [mark]: own }, mark, path, node);
}

function orderedOptions(options: Readonly<Record<string, unknown>>) {
  return Object.entries(options).sort(([a], [b]) => a.split('.').length - b.split('.').length);
}

/** Replace one expression atomically, retaining siblings in compound mark options. */
function withOption(options: Record<string, unknown>, path: string, value: unknown): Record<string, unknown> {
  const [key, ...rest] = path.split('.') as [string, ...string[]];
  if (!rest.length) return { ...options, [key]: value };
  if (/^\d+$/.test(rest[0]!)) {
    const list = Array.isArray(options[key]) ? [...options[key]] : key === 'markers' ? [] : [0, 0];
    const index = Number(rest.shift());
    const item = list[index];
    if (key === 'markers' && rest.length && item == null) return options;
    const base = record(item) ?? (key === 'markers' ? { marker: item } : {});
    list[index] = rest.length ? withOption(base, rest.join('.'), value) : value;
    return { ...options, [key]: list };
  }
  const own = record(options[key]);
  const base = key === 'label' && !(own && 'text' in own) ? { text: options[key] ?? null } : own ?? {};
  return { ...options, [key]: withOption(base, rest.join('.'), value) };
}

/** Look up a nested mark option, including indexed slots such as markers.1.size. */
export function valueAt(options: unknown, path: string) {
  return path.split('.').reduce<unknown>((node, key) => Array.isArray(node) ? node[Number(key)] : record(node)?.[key], options);
}

function applyOptions(mark: MarkDefinition, overrides: [string, unknown][], accepts: (path: string, value: unknown) => boolean) {
  let options: Record<string, unknown> = { ...mark.options };
  for (const [path, node] of overrides) {
    if (path.startsWith('marker.symbol.') && !record(options.marker)?.symbol) continue;
    if (path.startsWith('glow.') && !record(options.glow)) continue;
    if (accepts(path, node)) options = withOption(options, path, node);
  }
  return options;
}

const unset: Readonly<Record<string, unknown>> = { visible: true, marker: 'ellipse', route: 'straight', dash: false, glow: null, meet: 'center' };

/** Keep a marker's original slot until display, so deleting its sibling never redirects edits. */
export function styleEditor(mark: MarkDefinition, styles: MarkOptions, write: (path: string, value: unknown) => void) {
  const overrides = orderedOptions(styles[mark.id] ?? {});
  const options = applyOptions(mark, overrides, () => true);
  function set(path: string, value: unknown) {
    const beneath = applyOptions(mark, overrides, key => key !== path && !key.startsWith(path + '.'));
    write(path, equal(value, valueAt(beneath, path) ?? unset[path]) ? undefined : value);
  }
  const markers = Array.isArray(options.markers) ? options.markers : [];
  const slots = markers.flatMap((item, index) => item == null ? [] : [index]);
  if (mark.kind === 'edges') options.markers = slots.map(index => markers[index]);
  const inherited = mark.kind === 'edges' ? mark.options.markers?.length ?? 0 : 0;
  const current = { ...mark, options } as MarkDefinition;
  return { ...current, set,
    markerPath: (index: number) => 'markers.' + slots[index],
    addMarker: () => set('markers.' + markers.length, { marker: 'rectangle', at: 0.5 }),
    removeMarker: (index: number) => set('markers.' + slots[index], slots[index]! < inherited ? null : undefined),
  };
}

interface ResolvedMappings extends Pick<ViewConfig, 'layout' | 'ease' | 'title' | 'controls' | 'camera'> {
  space?: Scene['space']; theme: Exclude<Theme, string>; marks: readonly MarkDefinition[];
  /** The marks before this case's mappings: what a property reads once its own mapping is gone. */
  inherited: readonly MarkDefinition[];
  diagnostics: readonly Diagnostic[];
}

/**
 * Merge options atomically; expressions, arrays and compound options are never deep-merged. A mapping of what a run records waits
 * for `simulation`, drawing what it inherits until one has results.
 */
export function resolveMappings(defaults: readonly MarkDefinition[], layers: NetworkLayers,
  fields: (target: ElementTarget) => readonly FieldInfo[], simulation = false): ResolvedMappings {
  const diagnostics: Diagnostic[] = [];
  let marks = defaults.map(mark => ({ ...mark, options: { ...mark.options } } as MarkDefinition));
  const appearance: Pick<Scene, 'layout' | 'controls' | 'ease' | 'title'> & { camera?: NonNullable<ViewConfig['camera']> } = {};
  let space: Scene['space'] | undefined;
  let theme: Exclude<Theme, string> = {};
  for (const layer of ['site', 'browser'] as const) {
    const input = layers[layer];
    if (input === undefined) continue;
    const path = `${layer}.network`, data = record(input);
    const report = (at: string, message: string, code: Diagnostic['code'] = 'invalid') => diagnostics.push({ path: at, message, code });
    if (!data) { report(path, 'Expected view mappings.'); continue; }
    for (const key of Object.keys(data)) if (!['space', 'theme', 'marks', 'layout', 'controls', 'ease', 'title', 'camera'].includes(key)) report(`${path}.${key}`, 'Unrecognized view option.', 'unsupported');
    for (const key of ['layout', 'controls', 'ease', 'title', 'camera'] as const) {
      if (!Object.hasOwn(data, key)) continue;
      const parsed = networkSchema.shape[key].safeParse(data[key]);
      if (!parsed.success) { report(path + '.' + key, parsed.error.issues[0]!.message); continue; }
      const prev = record(appearance[key]), next = record(data[key]);
      const merged = key === 'controls' ? mergeControls(appearance.controls, data.controls)
        : key === 'camera' && prev && next ? { ...prev, ...next } : data[key];
      Object.assign(appearance, { [key]: merged });
    }
    if (data.space !== undefined) {
      const parsed = networkSchema.shape.space.safeParse(data.space);
      if (parsed.success) space = mergeSpace(space, parsed.data) as Scene['space'];
      else report(path + '.space', 'Invalid coordinate system or grid.');
    }
    if (data.theme !== undefined) {
      if (record(data.theme)) theme = mergeTheme(theme, record(data.theme)!);
      else report(`${path}.theme`, 'Invalid theme; using the inherited theme.');
    }
    if (layer === 'browser' || data.marks === undefined) continue;
    if (!Array.isArray(data.marks)) { report(`${path}.marks`, 'Expected an ordered list of marks.'); continue; }
    const inherited = new Map(marks.map(mark => [mark.id, mark]));
    const next: MarkDefinition[] = [], ids = new Set<string>();
    data.marks.forEach((input, index) => {
      const at = `${path}.marks[${index}]`, mark = readMark(input);
      if (!mark || ids.has(mark.id)) { report(at, 'Invalid or duplicate mark; preserved but inactive.'); return; }
      for (const key of Object.keys(record(input)!)) if (!['id', 'target', 'kind', 'options'].includes(key)) report(`${at}.${key}`, 'Unrecognized mark option; preserved.', 'unsupported');
      ids.add(mark.id);
      const base = inherited.get(mark.id);
      if (base && !sameMark(base, mark)) { report(at, 'Mark identity conflicts with the inherited mark.'); return; }
      const options: Record<string, unknown> = { ...base?.options };
      const available = new Map(fields(mark.target).map(field => [field.id, field]));
      for (const [key, value] of Object.entries(mark.options)) {
        const read = optionReads(key, value);
        const issue = optionIssue(key) ?? read.issue ?? numericIssue(value, numericConstraint(key));
        if (issue) { report(`${at}.options.${key}`, issue); continue; }
        if (!simulation && read.sampledRoot) continue;
        const missing = [...read.fields].filter(id => !available.has(measureOf(id).output));
        if (missing.some(id => id.startsWith('state.') || id.startsWith('partition.'))) continue;
        if (missing.length) { report(`${at}.options.${key}`, `Unknown field: ${missing.join(', ')}.`, 'missing-field'); continue; }
        options[key] = value;
      }
      next.push({ ...mark, options } as MarkDefinition);
    });
    marks = next;
  }
  function applyOverrides(mark: MarkDefinition, overridesByMark: MarkOptions, layer: string): MarkDefinition {
    const overrides = orderedOptions(overridesByMark[mark.id] ?? {});
    if (!overrides.length) return mark;
    const available = new Set(fields(mark.target).filter(f => !f.id.startsWith('state.') || f.presence.present).map(f => f.id));
    const options = applyOptions(mark, overrides, (path, node) => {
      const property = path.split('.')[0]!;
      const own = optionReads(path === property ? property : '', node);
      for (const id of own.fields) if ((!simulation && sampledName(id) !== null) || !available.has(measureOf(id).output)) return false;
      const issue = optionIssue(property) ?? own.issue ?? numericIssue(node, numericConstraint(property));
      if (issue) diagnostics.push({ path: layer + '.' + mark.id + '.' + path, message: issue, code: 'invalid' });
      return !issue;
    });
    if (layer === 'styles' && Array.isArray(options.markers)) options.markers = options.markers.filter(item => item != null);
    return { ...mark, options } as MarkDefinition;
  }
  if (layers.styles) marks = marks.map(mark => applyOverrides(mark, layers.styles!, 'styles'));
  const inherited = marks;
  if (layers.mappings) marks = marks.map(mark => applyOverrides(mark, layers.mappings!, 'mappings'));
  return { ...appearance, ...(space === undefined ? {} : { space }), theme, marks, inherited, diagnostics };
}
