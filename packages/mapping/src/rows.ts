import { signalLabel, type Measure } from 'case';
import type { Extent } from 'solver';
import type { MenuGroups } from 'ui';
import type { Mapping, Property } from './mapping.js';

/** The signal that is the time itself, which rests nowhere. */
export const time = 'time';

/** A signal's automatic extent: over the whole simulation, or of what shows. */
export interface AutoExtent { readonly field: string; readonly magnitude: boolean; readonly domain: 'all' | 'shown' }
/** The values behind the signals a property can read. A row keeps the same one for as long as it would answer the same. */
export interface SignalValues {
  /** The case's nominal frequency. */
  readonly baseHz: number;
  extent(of: AutoExtent, signal: AbortSignal): Promise<Extent | null>;
  /** Says the extent now, and again whenever a run widens or moves it. */
  watch(of: AutoExtent, signal: AbortSignal, update: (extent: Extent | null) => void, failed: (cause: unknown) => void): void;
  /** A few different values of a signal the case itself holds, to color apart. */
  examples(field: string, signal: AbortSignal): Promise<readonly (string | number)[]>;
}

/** A signal a property can read, as a menu offers it. */
interface MappingSignal {
  readonly id: string;
  readonly label: string;
  readonly description?: string | undefined;
  /** Whether the run shown lacks it, so it has no values until the next. */
  readonly later?: boolean;
}

/** One line of the mappings panel. */
export interface MappingRow {
  /** It among all rows. */
  readonly key: string;
  readonly property: Property;
  /** The property within its group, and on its own: `Color`, and `Bus color`. */
  readonly name: string;
  readonly label: string;
  /** What it is drawn by, of its own or what it inherits; null for nothing that can be edited here. */
  readonly mapping: Mapping | null;
  /** What it reads, by signal and measure. */
  readonly reads: readonly Measure[];
  /** The signals it reads that the run shown did not record. */
  readonly nextRun: readonly string[];
  /** The unit of the signal it scales. */
  readonly unit: string;
  /** The automatic extents its signal has, by name. */
  readonly extents: Readonly<Partial<Record<AutoExtent['domain'], string>>>;
  readonly values: SignalValues;
  signalLabel(id: string): string;
  choices(): readonly { readonly label: string; readonly items: readonly MappingSignal[] }[];
  choose(id: string): void;
  /** Throws what is wrong with a mapping that cannot be. */
  set(mapping: Mapping): void;
  /** Null while it reads nothing. */
  readonly remove: (() => void) | null;
}
/** What the editor of a mapping needs of what it draws. */
export type EditedMapping = Pick<MappingRow, 'property' | 'label' | 'reads' | 'unit' | 'extents' | 'values' | 'signalLabel' | 'set'>;
export interface MappingGroup {
  readonly id: string;
  readonly name: string;
  readonly rows: readonly MappingRow[];
  /** Has its properties read what they do on their own; null while they do. */
  readonly reset: (() => void) | null;
}

/** What the controls of a row are marked with, and those of each signal it can read. */
export const mappingMark = (key: string, signal?: string) => 'mapping:' + key + (signal === undefined ? '' : '=' + signal);
/** What a mapping reads that the run shown did not record. */
export const monitoredNext = (outputs: readonly string[]) => outputs.map(output => signalLabel(output)).join(', ') + ' on next run';

/** The signals `row` can read, to add its mapping or to change it. */
export function signalMenu(row: MappingRow): MenuGroups {
  return row.choices().map(group => ({ label: group.label, items: group.items.map(({ id, label, description, later }) => ({
    label, checked: row.reads.some(read => read.output === id), muted: !!later, mark: mappingMark(row.key, id),
    description: [description, later && monitoredNext([id])].filter(Boolean).join('\n') || undefined,
    run: () => row.choose(id),
  })) }));
}
