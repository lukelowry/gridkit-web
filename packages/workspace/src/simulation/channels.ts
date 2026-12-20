import { outputIds, targetKey, type Channel } from 'formats';
import { tableOf } from '../domain/data.js';
import { derivedColumn, derivedOutputs } from 'solver';

/** What a plot shows: the channels of one output of one scope, in one unit. */
export interface Quantity {
  readonly key: string;
  readonly label: string;
  /** Its recording table, Bus or a device class. */
  readonly scope: string;
  readonly output: string;
  readonly unit: string;
  readonly channels: readonly Channel[];
}

/** The case table that holds `channel`'s element: a table of the run's recording too. */
export const tableOfChannel = ({ element, class: type }: Channel) =>
  tableOf({ collection: element.collection, ...type && { class: type } });

/** Keep the union of monitored rows in case order. Series colors still use the original case positions. */
export function recordingTables(tables: ReadonlyMap<string, { ids: readonly string[]; first: number }>, channels: readonly Channel[]) {
  const selected = new Map<string, Int32Array | Map<number, number>>();
  for (const channel of channels) {
    const name = tableOfChannel(channel);
    if (!name) continue;
    let rows = selected.get(name);
    if (!rows) {
      const size = tables.get(name)!.ids.length;
      // A sparse map is smaller only when even the channel count is far below the case size.
      rows = channels.length * 16 < size ? new Map() : new Int32Array(size).fill(-1);
      selected.set(name, rows);
    }
    if (rows instanceof Map) rows.set(channel.row, 0);
    else rows[channel.row] = 0;
  }
  const recording = new Map<string, { ids: readonly string[]; series: Float32Array; row(index: number): number }>();
  for (const [name, rows] of selected) {
    const { ids, first } = tables.get(name)!;
    if (rows instanceof Map) {
      const order = [...rows.keys()].sort((a, b) => a - b);
      order.forEach((index, row) => rows.set(index, row));
      recording.set(name, { ids: order.map(i => ids[i]!), series: Float32Array.from(order, i => first + i), row: i => rows.get(i)! });
    } else {
      let count = 0;
      for (let i = 0; i < rows.length; i++) if (rows[i] === 0) rows[i] = count++;
      const kept = count === ids.length ? ids : ids.filter((_, i) => rows[i]! >= 0);
      const series = new Float32Array(count);
      for (let i = 0; i < rows.length; i++) if (rows[i]! >= 0) series[rows[i]!] = first + i;
      recording.set(name, { ids: kept, series, row: i => rows[i]! });
    }
  }
  return recording;
}

// Each quantity covers one table and identifies one channel per element in it.
const indices = new WeakMap<Quantity, Map<string, Channel>>();
export function byElement(quantity: Quantity) {
  let index = indices.get(quantity);
  if (!index) {
    indices.set(quantity, index = new Map());
    for (const channel of quantity.channels) index.set(channel.element.id, channel);
  }
  return index;
}
/** Whether `x` and `y` share an element, so a plot can draw one against the other. */
export function overlap(x: Quantity, y: Quantity) {
  return x.scope === y.scope &&
    x.channels.some(channel => byElement(y).has(channel.element.id));
}
/** Whether `color` records an element the plot of `y`, against time or `x`, draws. */
export function canColorChannels(x: Quantity | null, y: Quantity, color: Quantity) {
  const primary = x ?? y;
  if (primary.scope !== color.scope) return false;
  const colors = byElement(color);
  return primary.channels.some(({ element }) => colors.has(element.id) && (!x || byElement(y).has(element.id)));
}

// The same case and monitor selection can be run many times. Reuse its channel layout.
const frequencies = new WeakMap<readonly Channel[], readonly Channel[]>();
export function withFrequencies(recorded: readonly Channel[]): readonly Channel[] {
  let channels = frequencies.get(recorded);
  if (!channels) {
    channels = [...recorded, ...derivedChannels(recorded)];
    frequencies.set(recorded, channels);
  }
  return channels;
}

export function derivedChannels(recorded: readonly Channel[]): Channel[] {
  const channels: Channel[] = [];
  for (const channel of recorded) if (channel.element.collection === 'buses' && channel.output === outputIds.angle)
    for (const { output, unit, label } of derivedOutputs)
      channels.push({ ...channel, output, unit, description: label, column: derivedColumn(output, channel.column) });
  return channels;
}

export function channelLabel(channel: Channel) {
  return (channel.class ?? (channel.element.collection === 'buses' ? 'Bus' : 'Device')) + ' ' + channel.label;
}

// GridKit records all bus models under Bus, and each device class under its own table.
export const quantityKey = (table: string, output: string, unit: string) => JSON.stringify([table, output, unit]);

const quantitiesByChannels = new WeakMap<readonly Channel[], readonly Quantity[]>();
export function quantitiesOf(channels: readonly Channel[]): readonly Quantity[] {
  const cached = quantitiesByChannels.get(channels);
  if (cached) return cached;
  // Adjacent channels of a table reuse keys without encoding one string per element.
  let previous: Channel | undefined, scope: string | null = null;
  const keys = new Map<string, Map<string, string>>();
  const quantities = new Map<string, Omit<Quantity, 'key' | 'channels' | 'label'> & { label: string; channels: Channel[] }>();
  for (const channel of channels) {
    if (channel.class !== previous?.class || channel.element.collection !== previous?.element.collection) {
      scope = tableOfChannel(channel);
      previous = channel;
      keys.clear();
    }
    if (!scope) continue;
    const { output, unit } = channel;
    let units = keys.get(output);
    if (!units) keys.set(output, units = new Map());
    let key = units.get(unit);
    if (!key) units.set(unit, key = quantityKey(scope, output, unit));
    let quantity = quantities.get(key);
    if (!quantity) {
      quantity = { label: channel.description || output, scope, output, unit, channels: [] };
      quantities.set(key, quantity);
    }
    if (quantity.label !== (channel.description || output)) quantity.label = output;
    quantity.channels.push(channel);
  }
  const result = [...quantities].map(([key, quantity]) => ({ key, ...quantity }));
  quantitiesByChannels.set(channels, result);
  return result;
}

const targetsByChannels = new WeakMap<readonly Channel[], ReadonlyMap<string, ReadonlySet<string>>>();
/** Recorded output names by collection and model class, including derived channels. */
export function outputsByTarget(channels: readonly Channel[]): ReadonlyMap<string, ReadonlySet<string>> {
  const cached = targetsByChannels.get(channels);
  if (cached) return cached;
  const byTarget = new Map<string, Set<string>>();
  function names(key: string) {
    let fields = byTarget.get(key);
    if (!fields) byTarget.set(key, fields = new Set());
    return fields;
  }
  // Channels are grouped by class. Resolve the two sets once per group.
  let previous: Channel | undefined, all: Set<string>, group: Set<string>;
  for (const channel of channels) {
    const { element: { collection }, class: kind, output } = channel;
    if (!previous || previous.class !== kind || previous.element.collection !== collection) {
      all = names(targetKey({ collection }));
      group = kind ? names(targetKey({ collection, class: kind })) : all;
      previous = channel;
    }
    all!.add(output);
    group!.add(output);
  }
  targetsByChannels.set(channels, byTarget);
  return byTarget;
}
