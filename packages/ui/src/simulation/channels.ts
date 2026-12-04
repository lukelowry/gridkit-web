import { portsOf, targetKey, type CaseDocument } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';

import { derivedColumn, derivedOutputs } from './derived.js';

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

/**
 * `recorded`, and each derived output of every element the run records all its inputs of: its own, and the bus's at each port it
 * reads. Solver columns begin with a model name; a derived column names its inputs verbatim after its output.
 */
export function derivedChannels(document: CaseDocument, recorded: readonly Channel[]): Channel[] {
  const byElement = new Map<string, Map<string, string>>();
  for (const { element, output, column } of recorded) {
    let outputs = byElement.get(element.id);
    if (!outputs) byElement.set(element.id, outputs = new Map());
    outputs.set(output, column);
  }
  const channels = [...recorded], seen = new Set<string>();
  for (const channel of recorded) {
    if (seen.has(channel.element.id)) continue;
    seen.add(channel.element.id);
    const row = document.get(channel.element), ports = row ? portsOf(row) : {};
    for (const derived of derivedOutputs) if (derived.collection === channel.element.collection && (derived.collection === 'buses' || row?.value.class === 'Branch')) {
      const columns = derived.inputs.map(input => {
        const port = 'port' in input ? ports[input.port] : undefined;
        const element = 'port' in input ? typeof port === 'object' && port.collection === 'buses' ? port.id : '' : channel.element.id;
        return byElement.get(element)?.get(input.output);
      });
      if (columns.every(column => column !== undefined))
        channels.push({ ...channel, output: derived.output, unit: derived.unit, description: derived.label, column: derivedColumn(derived.output, columns) });
    }
  }
  return channels;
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
