import { measureOf, sampledField, sampledName, signalsOf, type OpenState } from 'case';
import { nominalVoltage, outputIds, type CaseDocument, type FieldInfo, type Partition } from 'formats';
import { defaultMapping, mappingSchema, type Mapping } from 'mapping';
import * as z from 'zod';
import type { NetworkSettings } from './fields.js';
import { classFields } from './classes.js';
import { markNames, marks, type Mark } from './marks.js';
import { partitioned, partitionFields } from './partition.js';
import { colorOf, isSignal, type NetworkProperty } from './properties.js';

/** A case's own mappings, by mark and by the path of the property. */
export type Mappings = { readonly [M in Mark]?: Readonly<Record<string, Mapping>> };
/** Those as they are kept. */
export const mappingsSchema: z.ZodType<Mappings> = z.partialRecord(z.enum(markNames), z.record(z.string(), mappingSchema));
/** The signals each mark can read, by ID: of the case, of the state and partition open with it, and of any run. */
export type Signals = Readonly<Record<Mark, ReadonlyMap<string, FieldInfo>>>;
/** What the marks are mapped by: a case's own mappings over what each property inherits. */
export interface Mapped {
  readonly own: Mappings;
  readonly signals: Signals;
  readonly settings: Pick<NetworkSettings, 'styles' | 'changeColor'>;
}
/** A mapping that reads a signal, as each here does unless it is off. */
export type Reading = Extract<Mapping, { field: string }>;

export function signalsBy(document: CaseDocument, state: OpenState | null, partition: Partition | null): Signals {
  const of = (mark: Mark) => {
    const { target } = marks[mark], total = document.count(target);
    const given = [...signalsOf(document)(target), ...state?.fields(target) ?? [], ...partition ? partitionFields(partition, mark, total) : []].filter(isSignal);
    return new Map([...given, ...classFields(document, mark)].map(signal => [signal.id, signal]));
  };
  return { buses: of('buses'), branches: of('branches') };
}

/**
 * What a property is mapped by on its own, first to last. A bus is colored by its voltage once that is recorded, else by its partition,
 * else by its nominal voltage. A branch shows where a partition shows its buses.
 */
export function inherited({ own, signals, settings: { styles, changeColor } }: Mapped, mark: Mark, { path }: NetworkProperty): readonly Reading[] {
  if (mark === 'buses' && path === colorOf.path) return [sampledField(outputIds.voltage), 'partition.name', nominalVoltage].flatMap(id => {
    const signal = signals.buses.get(id);
    return signal && colorOf.takes(signal) ? [defaultMapping(colorOf, signal, changeColor) as Reading] : [];
  });
  const filter = mark === 'branches' && path === 'visible' && styles.branches?.visible !== false ? own.buses?.visible : undefined;
  return filter?.kind === 'field' && partitioned(filter.field) ? [filter] : [];
}

/** Whether a mapping reads the state open with the case. */
export const stated = ({ field }: Reading) => field.startsWith('state.');
/** Whether an output is there to be drawn of a mark's elements. */
export type Recorded = (mark: Mark, output: string) => boolean;
/** Whether the signal a mapping reads is there. */
export const readable = ({ signals }: Mapped, mark: Mark, recorded: Recorded) => ({ field }: Reading) => {
  const output = sampledName(field);
  return signals[mark].has(measureOf(field).output) && (output === null || recorded(mark, measureOf(output).output));
};

/**
 * What draws `property`: the first mapping whose signal is there, its own before what it inherits. A state may leave some elements out:
 * they draw by the next that reads none of it.
 */
export function drawnBy(mapped: Mapped, mark: Mark, property: NetworkProperty, recorded: Recorded): readonly [] | readonly [Reading, Reading?] {
  const own = mapped.own[mark]?.[property.path];
  if (own?.kind === 'off') return [];
  const [first, ...rest] = [...own && 'field' in own ? [own] : [], ...inherited(mapped, mark, property)].filter(readable(mapped, mark, recorded));
  if (!first) return [];
  const next = stated(first) ? rest.find(mapping => !stated(mapping)) : undefined;
  return next ? [first, next] : [first];
}
