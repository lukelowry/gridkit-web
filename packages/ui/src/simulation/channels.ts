import { targetKey } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';

import { derivedColumn, derivedInput, derivedOutputs } from './derived.js';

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

/** `recorded`, and each derived output of every bus it records the angle of, its column named after that angle's. */
export function derivedChannels(recorded: readonly Channel[]): Channel[] {
  const channels = [...recorded];
  for (const channel of recorded) if (channel.element.collection === 'buses' && channel.output === derivedInput)
    for (const { output, unit, label } of derivedOutputs)
      channels.push({ ...channel, output, unit, description: label, column: derivedColumn(output, channel.column) });
  return channels;
}

export function channelLabel(channel: Channel) {
  return (channel.class ?? (channel.element.collection === 'buses' ? 'Bus' : 'Device')) + ' ' + channel.label;
}

/** A quantity never combines different units or bus/device scopes. */
export function quantitiesOf(channels: readonly Channel[]): Quantity[] {
  const quantities = new Map<string, Omit<Quantity, 'key' | 'channels' | 'label'> & { label: string; channels: Channel[] }>();
  for (const channel of channels) {
    const { output, unit, element } = channel, key = JSON.stringify([element.collection, output, unit]);
    let quantity = quantities.get(key);
    if (!quantity) {
      quantity = { label: channel.description || output, scope: element.collection === 'buses' ? 'Buses' : 'Devices', output, unit, channels: [] };
      quantities.set(key, quantity);
    }
    if (quantity.label !== (channel.description || output)) quantity.label = output;
    quantity.channels.push(channel);
  }
  return [...quantities].map(([key, quantity]) => ({ key, ...quantity }));
}

/** Recorded output names by collection and model class, including derived channels. */
export function outputsByTarget(channels: readonly Channel[]): ReadonlyMap<string, ReadonlySet<string>> {
  const byTarget = new Map<string, Set<string>>();
  const add = (key: string, output: string) => {
    let fields = byTarget.get(key);
    if (!fields) byTarget.set(key, fields = new Set());
    fields.add(output);
  };
  for (const { element, class: kind, output } of channels) {
    add(targetKey({ collection: element.collection }), output);
    if (kind) add(targetKey({ collection: element.collection, class: kind }), output);
  }
  return byTarget;
}
