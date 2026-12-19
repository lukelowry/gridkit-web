import { outputIds } from 'solver';
import { targetKey, type Channel } from 'solver';

import { tableOf } from '../domain/data.js';
import { derivedColumn, derivedOutputs } from '../domain/derived.js';

/** What a plot shows: the channels of one output of one scope, in one unit. */
export interface Quantity {
  readonly key: string;
  readonly label: string;
  /** The elements it covers, which group the choices. */
  readonly scope: string;
  readonly output: string;
  readonly unit: string;
  readonly channels: readonly Channel[];
}

/** The case table that holds `channel`'s element: a table of the run's recording too. */
export const tableOfChannel = ({ element, class: type }: Channel) =>
  tableOf({ collection: element.collection, ...type && { class: type } });
/** The case tables `quantity`'s elements lie in. */
const tables = new WeakMap<Quantity, string[]>();
export function tablesOf(quantity: Quantity) {
  let names = tables.get(quantity);
  if (!names) {
    const unique = new Set<string>();
    for (const channel of quantity.channels) {
      const table = tableOfChannel(channel);
      if (table) unique.add(table);
    }
    tables.set(quantity, names = [...unique]);
  }
  return names;
}

// Each quantity covers one collection and identifies one channel per element in it.
const indices = new WeakMap<Quantity, Map<string, Channel>>();
export function byElement(quantity: Quantity) {
  let index = indices.get(quantity);
  if (!index) {
    indices.set(quantity, index = new Map());
    for (const channel of quantity.channels) index.set(channel.element.id, channel);
  }
  return index;
}
/** Match a physical quantity by case identity, independent of column order and solver labels. */
export function matches(channel: Channel, peers: ReadonlyMap<string, Channel>) {
  const other = peers.get(channel.element.id);
  return !!other && other.class === channel.class && !!tableOfChannel(channel);
}

/** Whether `x` and `y` share an element, so a plot can draw one against the other. */
export function overlap(x: Quantity, y: Quantity) {
  return x.channels[0]?.element.collection === y.channels[0]?.element.collection &&
    x.channels.some(channel => byElement(y).has(channel.element.id));
}
/** Whether `color` records an element the plot of `y`, against time or `x`, draws. */
export function canColorChannels(x: Quantity | null, y: Quantity, color: Quantity) {
  const primary = x ?? y;
  if (primary.scope !== color.scope) return false;
  const colors = byElement(color);
  return primary.channels.some(({ element }) => colors.has(element.id) && (!x || byElement(y).has(element.id)));
}

/** Create the optional columns only after their data is available. */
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

/** A quantity never combines different units or bus/device scopes. */
export const quantityKey = (collection: string, output: string, unit: string) => JSON.stringify([collection, output, unit]);

const quantitiesByChannels = new WeakMap<readonly Channel[], readonly Quantity[]>();
export function quantitiesOf(channels: readonly Channel[]): readonly Quantity[] {
  const cached = quantitiesByChannels.get(channels);
  if (cached) return cached;
  const keys = new Map<string, Map<string, string>>();
  const quantities = new Map<string, Omit<Quantity, 'key' | 'channels' | 'label'> & { label: string; channels: Channel[] }>();
  for (const channel of channels) {
    const { output, unit, element } = channel;
    const name = element.collection + ':' + output;
    let units = keys.get(name);
    if (!units) keys.set(name, units = new Map());
    let key = units.get(unit);
    if (!key) units.set(unit, key = quantityKey(element.collection, output, unit));
    let quantity = quantities.get(key);
    if (!quantity) {
      quantity = { label: channel.description || output, scope: element.collection === 'buses' ? 'Buses' : 'Devices', output, unit, channels: [] };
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
