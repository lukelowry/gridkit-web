import type { Scene, Theme } from 'latkit';
import { record, type ElementTarget, type FieldInfo } from '@gridkit/library';
import { optionIssue, mergeControls, mergeSpace, mergeTheme, readMark, sameMark, type MarkDefinition, type Diagnostic, type ViewConfig } from '../domain/views.js';
import { networkSchema } from '../domain/view-schemas.js';
import { optionReads } from '../domain/expressions.js';
import { numericConstraint, numericIssue } from './numeric.js';
import { measureOf } from '../domain/measure.js';

/** The network's mappings: the deployment's, then this browser's over them. */
export interface NetworkLayers { readonly site?: unknown; readonly browser?: unknown }

export interface ResolvedMappings extends Pick<ViewConfig, 'layout' | 'ease' | 'title' | 'controls' | 'camera'> { space?: Scene['space']; theme: Exclude<Theme, string>; marks: readonly MarkDefinition[]; diagnostics: readonly Diagnostic[] }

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
    if (data.marks === undefined) continue;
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
        if (missing.length) { report(`${at}.options.${key}`, `Unknown field: ${missing.join(', ')}.`, 'missing-field'); continue; }
        options[key] = value;
      }
      next.push({ ...mark, options } as MarkDefinition);
    });
    marks = next;
  }
  return { ...appearance, ...(space === undefined ? {} : { space }), theme, marks, diagnostics };
}
