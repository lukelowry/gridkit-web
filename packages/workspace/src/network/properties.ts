import { record, targetKey, type FieldInfo } from '@gridkit/library';
import type { NetworkPlan } from './plan.js';
import type { MarkDefinition } from './marks.js';
import { optionReads } from './expressions.js';
import { flowReach, measureOf, outputMeasure, type Basis, type Measure } from '../domain/measure.js';
import { sampledName, signalAvailable, signalLabel } from '../domain/signals.js';
import type { IconName } from '../icons.js';
import { encodingOf, type Encoding, type OptionControl } from './encoding.js';
import { describeScale, type ScaleDescription } from './scales.js';
import { valueAt, type MarkOptions } from './options.js';

/** A property of a mark a signal can map to: what it is called, how it is edited, what it outputs, and which signals it takes. */
export interface MappedProperty {
  path: string; title: string; control: OptionControl; range: [number, number]; advanced: boolean;
  /** Whether it can read `signal`. */
  takes: (signal: FieldInfo) => boolean;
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

/** What `property` of `mark` is called beside its mark's: Bus color. */
export const propertyLabel = (mark: MarkDefinition, property: Pick<MappedProperty, 'title'>) => markName(mark) + ' ' + property.title;
/** A signal is what a table shows of an element: its ID and name, its parameters, its state, and what a run records. */
const signal = (id: string) => ['number', 'id', 'signal_id', 'name'].includes(id) || (id.startsWith('params.') || id.startsWith('state.') || id.startsWith('partition.') || sampledName(id) !== null);
/** The signals of `fields` that `property` can read: those it takes that any element has. */
export function signalsFor(property: MappedProperty, fields: readonly FieldInfo[]): FieldInfo[] {
  return fields.filter(field => signal(field.id) && field.presence.present > 0 && property.takes(field));
}

/** The mark of a measure that reads other than an output's value. */
export const basisIcons: Readonly<Record<Exclude<Basis, 'value'>, IconName>> = { change: 'delta', percent: 'percent' };

/** A property of a mark drawn: what it reads, of its own mapping or the layers beneath, and what it can. */
export interface PropertyRow extends MappedProperty {
  mark: string; key: string; name: string; label: string; reads: Measure[];
  encoding: Encoding; scale: ScaleDescription | null;
  /** The outputs it reads without a mapping of its own. */
  inherits: string[];
  signals: FieldInfo[];
  signalLabel(id: string): string;
  /** The outputs it reads that have no values yet, neither recorded nor monitored by the case: the next run monitors them. */
  nextRun: string[];
}
export type ScaledProperty = PropertyRow & { scale: ScaleDescription };
/**
 * The properties of each mark drawn, the one on top first: `own`, the case's mappings, over the layers beneath, `inherited`, and
 * the outputs a run has `recorded` of each target.
 */
export function propertyGroups({ summary, marks, inherited, fields }: NetworkPlan, own: MarkOptions, recorded: ReadonlyMap<string, ReadonlySet<string>> | null) {
  const monitored = recorded ?? summary.monitored;
  const bases = new Map(inherited.map(mark => [mark.id, mark]));
  return marks.toReversed().map(mark => {
    const key = targetKey(mark.target), mine = own[mark.id], outputs = recorded?.get(key);
    const signals = fields(mark.target).filter(field => signalAvailable(field.id, outputs));
    const labels = new Map(signals.filter(field => field.id.startsWith('partition.')).map(field => [field.id, field.label]));
    const nameOf = (id: string) => labels.get(id) ?? signalLabel(id);
    const base = bases.get(mark.id) ?? mark;
    // What has values: what the run recorded, else, before one, what the case itself monitors.
    const available = monitored.get(key);
    /** Whether the output `id` names has no values yet: the next run monitors it. */
    const later = (id: string) => { const name = sampledName(id); return name !== null && !available?.has(name); };
    const rows = propertiesOf(mark).map((property): PropertyRow => {
      const value = mine && Object.hasOwn(mine, property.path) ? mine[property.path] : property.path === 'color' ? mark.mappingColor : optionAt(mark, property.path);
      const all = readsAt(property.path, value), reads = all.filter(read => signalAvailable(read.output, outputs));
      const beneath = optionAt(base, property.path);
      const inheritedReads = beneath === value ? all : readsAt(property.path, beneath);
      const choices = signalsFor(property, signals), encoding = encodingOf(value, property.control);
      return { ...property, mark: mark.id, key: mark.id + '/' + property.path, name: property.title[0]!.toUpperCase() + property.title.slice(1),
        label: propertyLabel(mark, property), encoding, scale: reads.length ? describeScale(property, encoding, choices) : null,
        reads, nextRun: reads.map(read => read.output).filter(later),
        inherits: inheritedReads.map(read => read.output), signals: choices, signalLabel: nameOf };
    });
    const scales = rows.filter((row): row is ScaledProperty => row.scale !== null);
    return { mark, name: markName(mark), rows, scales, later };
  });
}

/** What `mark` sets `path` of its options to. */
export function optionAt(mark: MarkDefinition, path: string): unknown {
  if (path === 'label.text') {
    const label = mark.options.label;
    return label && typeof label === 'object' && 'text' in label ? label.text : label;
  }
  return valueAt(mark.options, path);
}
/** The columns `value`, set at `path`, reads, each by its measure: `mon.Vm~change` reads `mon.Vm` by its change. */
export function readsAt(path: string, value: unknown): Measure[] {
  return [...optionReads(path.includes('.') ? '' : path, value).fields].map(measureOf);
}
