import { field, type CustomColormap } from 'latkit';
import { record, type FieldInfo, type FieldKind } from '@gridkit/library';
import type { MarkDefinition } from '../domain/views.js';
import { optionReads } from '../domain/expressions.js';
import { flowReach, measureOf, type Measure } from '../domain/measure.js';
import { sampledName } from '../simulation/sampled.js';
import { encodingOf, nodeOf, type OptionControl } from './encoding.js';
import { numericConstraint } from './numeric.js';

/** A property of a mark a column can map to: what it is called, how it is edited, and the kinds of column that can. */
export interface MappedProperty {
  path: string; title: string; control: OptionControl | 'direct'; range: [number, number]; advanced: boolean;
  kinds: readonly FieldKind[];
}
export interface Destination {
  mark: string; path: string; label: string; control: OptionControl | 'direct';
  range: [number, number]; advanced: boolean;
}

/** What a mark's properties are named after: its class, or Bus and Branch. */
export function markName(mark: MarkDefinition): string {
  return mark.id === 'buses' ? (mark.target.class ?? 'Bus') : mark.id === 'branches' ? 'Branch'
    : mark.id === 'devices:' + mark.target.class ? mark.target.class! : mark.id;
}

const values: readonly FieldKind[] = ['number', 'text'], numbers: readonly FieldKind[] = ['number'], flags: readonly FieldKind[] = ['bool'];

/** The properties of `mark` a column can map to, in the order they are offered: the common ones, then the advanced. */
export function propertiesOf(mark: MarkDefinition): MappedProperty[] {
  const result: MappedProperty[] = [];
  function add(path: string, title: string, control: MappedProperty['control'], kinds: readonly FieldKind[], range: [number, number] = [3, 12], advanced = false) {
    result.push({ path, title, control, range, advanced, kinds });
  }
  add('color', 'color', 'color', values);
  if (mark.kind === 'vertices') {
    add('radius', 'radius', 'number', values);
    add('bearing', 'bearing', 'number', values, [0, 360]);
    add('elevation', 'elevation', 'number', values, [0, 40]);
  } else {
    add('width', 'width', 'number', values, [1, 6]);
    add('flow', 'flow', 'speed', numbers, [-60, 60]);
  }
  add('label.text', 'label', 'label', values);
  add('visible', 'visibility', 'direct', flags);
  const label = record(mark.options.label);
  if (label?.text != null) add('label.place', 'label position', 'direct', ['text'], [0, 1], true);
  if (mark.kind === 'edges') {
    if (Array.isArray(mark.options.blend)) {
      add('blend.0', 'blend start', 'number', numbers, [0, 1], true);
      add('blend.1', 'blend end', 'number', numbers, [0, 1], true);
    } else add('blend', 'color change position', 'number', numbers, [0, 1], true);
    for (const [index, marker] of (mark.options.markers ?? []).entries()) {
      const prefix = 'markers.' + index + '.', title = 'marker ' + (index + 1) + ' ';
      add(prefix + 'at', title + 'position', 'number', numbers, [0, 1], true);
      add(prefix + 'size', title + 'size', 'number', numbers, [2, 10], true);
      add(prefix + 'offset', title + 'offset', 'number', numbers, [-6, 6], true);
      if (record(record(marker)?.marker)?.symbol) add(prefix + 'marker.symbol.index', title + 'symbol index', 'direct', numbers, [0, 1], true);
      add(prefix + 'color', title + 'color', 'color', values, [0, 1], true);
      add(prefix + 'visible', title + 'visibility', 'direct', flags, [0, 1], true);
    }
  }
  if (mark.options.glow) add('glow.opacity', 'glow opacity', 'number', numbers, [0, 1], true);
  if (mark.kind === 'vertices' && record(mark.options.marker)?.symbol) add('marker.symbol.index', 'symbol index', 'direct', numbers, [0, 1], true);
  if (label?.text != null) for (const [i, axis] of ['X', 'Y'].entries()) add('label.offset.' + i, 'label ' + axis + ' offset', 'number', numbers, [0, 12], true);
  return result;
}

/** Where `property` of `mark` maps a column, named by its mark: Bus color. */
export function destinationOf(mark: MarkDefinition, { kinds: _, title, ...property }: MappedProperty): Destination {
  return { ...property, mark: mark.id, label: markName(mark) + ' ' + title };
}
/** A signal is what a table shows of an element: its ID and name, its parameters, its state, and what a run records. */
const signal = (id: string) => ['number', 'id', 'signal_id', 'name'].includes(id) || /^(params|state|sim)\./.test(id);
/** The signals of `fields` that `property` can read: those of a kind it takes that any element has. */
export function signalsFor(property: MappedProperty, fields: readonly FieldInfo[]): FieldInfo[] {
  return fields.filter(field => signal(field.id) && field.kind && property.kinds.includes(field.kind) && field.presence.present > 0);
}
/** Whether the mapping editor adjusts `value`, set at `property`, as reading `id` alone. */
export function editable(property: MappedProperty, value: unknown, id: string): boolean {
  if (property.control === 'direct' || (property.control === 'label' && !id.startsWith('sim.'))) return false;
  const encoding = encodingOf(value, property.control);
  return encoding.kind !== 'formula' || record(value)?.match === '$' + id;
}

/** What `mark` sets `path` of its options to. */
export function optionAt(mark: MarkDefinition, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => Array.isArray(value) ? value[Number(key)] : record(value)?.[key], mark.options);
}
/** The columns `value`, set at `path`, reads, each by its measure: `sim.Vm~change` reads `sim.Vm` by its change. */
export function readsAt(path: string, value: unknown): Measure[] {
  return [...optionReads(path.includes('.') ? '' : path, value).fields].map(measureOf);
}

export function categoryMap(values: readonly (string | number)[]): CustomColormap {
  const colors = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#d55e00', '#56b4e9', '#785da7', '#737373'];
  return { kind: 'categorical', values: [...values], categories: values.map(String), colors: values.map((_, i) => colors[i % colors.length]!) };
}

export function speedDomain(id: string): [number, number] {
  const { output, basis } = measureOf(id);
  const reach = flowReach({ output: sampledName(output) ?? output, basis });
  return [-reach, reach];
}

export function mapColumn(info: FieldInfo, destination: Destination, samples: () => (string | number)[]): unknown {
  const id = info.id, { control, range } = destination;
  if (control === 'label' || control === 'direct') return field(id).toJSON();
  if (control === 'color') return nodeOf({ kind: 'colormap', field: id, colormap: info.kind === 'text' ? categoryMap(samples()) : 'viridis' });
  if (info.kind === 'text') {
    const values = samples();
    return field(id).match(values.map((value, i) => [value, range[0] + (range[1] - range[0]) * i / Math.max(1, values.length - 1)]), range[0]).toJSON();
  }
  return nodeOf({ kind: 'scale', field: id, scale: range, ...control === 'speed' && { domain: speedDomain(id) } }, numericConstraint(destination.path));
}
