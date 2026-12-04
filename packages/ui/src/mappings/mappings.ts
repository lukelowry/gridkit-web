import type { CustomColormap } from 'latkit';
import { record, type FieldInfo } from '@gridkit/library';
import type { MarkDefinition } from '../domain/views.js';
import { optionReads } from '../domain/expressions.js';
import { flowReach, measureOf, outputMeasure, type Measure } from '../domain/measure.js';
import { encodingOf, type OptionControl } from './encoding.js';

/** A property of a mark a signal can map to: what it is called, how it is edited, what it outputs, and which signals it takes. */
export interface MappedProperty {
  path: string; title: string; control: OptionControl | 'direct'; range: [number, number]; advanced: boolean;
  /** Whether it can read `signal`. */
  takes: (signal: FieldInfo) => boolean;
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

const number = (signal: FieldInfo) => signal.kind === 'number';
const flag = (signal: FieldInfo) => signal.kind === 'bool';
/** A color reads a number along a map, or a text with categories, a color each. */
const colorable = (signal: FieldInfo) => number(signal) || (signal.kind === 'text' && !!signal.categories?.length);
const writable = (signal: FieldInfo) => number(signal) || signal.kind === 'text';
/** Comets move for an output that says how fast is full speed. */
const moving = (signal: FieldInfo) => number(signal) && flowReach(outputMeasure(signal.id)) !== undefined;

/**
 * The properties of `mark` a signal can map to, in the order they are offered: the common ones, then the advanced. Each outputs
 * across its range in its own units; elevation in the drawing's heights, which the scene stands on every case.
 */
export function propertiesOf(mark: MarkDefinition): MappedProperty[] {
  const result: MappedProperty[] = [];
  function add(path: string, title: string, control: MappedProperty['control'], takes: MappedProperty['takes'], range: [number, number] = [3, 12], advanced = false) {
    result.push({ path, title, control, range, advanced, takes });
  }
  add('color', 'color', 'color', colorable);
  if (mark.kind === 'vertices') {
    add('radius', 'radius', 'number', number);
    add('bearing', 'bearing', 'number', number, [0, 360]);
    add('elevation', 'elevation', 'number', number, [0, 1]);
  } else {
    add('width', 'width', 'number', number, [1, 6]);
    add('flow', 'comet speed', 'speed', moving, [-60, 60]);
  }
  add('label.text', 'label', 'label', writable);
  add('visible', 'visibility', 'direct', flag);
  if (mark.kind === 'edges') {
    if (Array.isArray(mark.options.blend)) {
      add('blend.0', 'blend start', 'number', number, [0, 1], true);
      add('blend.1', 'blend end', 'number', number, [0, 1], true);
    } else add('blend', 'color change position', 'number', number, [0, 1], true);
    for (const [index, marker] of (mark.options.markers ?? []).entries()) {
      const prefix = 'markers.' + index + '.', title = 'marker ' + (index + 1) + ' ';
      add(prefix + 'at', title + 'position', 'number', number, [0, 1], true);
      add(prefix + 'size', title + 'size', 'number', number, [2, 10], true);
      add(prefix + 'offset', title + 'offset', 'number', number, [-6, 6], true);
      if (record(record(marker)?.marker)?.symbol) add(prefix + 'marker.symbol.index', title + 'symbol index', 'direct', number, [0, 1], true);
      add(prefix + 'color', title + 'color', 'color', colorable, [0, 1], true);
      add(prefix + 'visible', title + 'visibility', 'direct', flag, [0, 1], true);
    }
  }
  if (mark.options.glow) add('glow.opacity', 'glow opacity', 'number', number, [0, 1], true);
  if (mark.kind === 'vertices' && record(mark.options.marker)?.symbol) add('marker.symbol.index', 'symbol index', 'direct', number, [0, 1], true);
  if (optionAt(mark, 'label.text') != null) for (const [i, axis] of ['X', 'Y'].entries()) add('label.offset.' + i, 'label ' + axis + ' offset', 'number', number, [0, 12], true);
  return result;
}

/** Where `property` of `mark` maps a signal, named by its mark: Bus color. */
export function destinationOf(mark: MarkDefinition, { takes: _, title, ...property }: MappedProperty): Destination {
  return { ...property, mark: mark.id, label: markName(mark) + ' ' + title };
}
/** A signal is what a table shows of an element: its ID and name, its parameters, its state, and what a run records. */
const signal = (id: string) => ['number', 'id', 'signal_id', 'name'].includes(id) || /^(params|state|sim)\./.test(id);
/** The signals of `fields` that `property` can read: those it takes that any element has. */
export function signalsFor(property: MappedProperty, fields: readonly FieldInfo[]): FieldInfo[] {
  return fields.filter(field => signal(field.id) && field.presence.present > 0 && property.takes(field));
}
/** Whether the mapping editor adjusts `value`, set at `property`, as reading `id` alone. */
export function editable(property: MappedProperty, value: unknown, id: string): boolean {
  if (property.control === 'direct' || (property.control === 'label' && !id.startsWith('sim.'))) return false;
  const encoding = encodingOf(value, property.control);
  return encoding.kind !== 'formula' || record(value)?.match === '$' + id;
}

/** What `mark` sets `path` of its options to. */
export function optionAt(mark: MarkDefinition, path: string): unknown {
  if (path === 'label.text') {
    const label = mark.options.label;
    return label && typeof label === 'object' && 'text' in label ? label.text : label;
  }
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
