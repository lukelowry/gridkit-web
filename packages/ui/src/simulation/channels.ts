import { portsOf, type CaseDocument } from '@gridkit/library';
import type { Channel } from '@gridkit/library/gridkit';

import { derivedColumn, derivedOutput, derivedOutputs } from './derived.js';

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
 * What an output measures. A branch's power and current are what it delivers into the bus at its from end (1) or its to end (2),
 * so its power into the to bus is positive while power flows from its from bus to its to bus.
 */
const outputNames: Readonly<Record<string, string>> = {
  Vm: 'Voltage magnitude', Va: 'Voltage angle', Vr: 'Real voltage', Vi: 'Imaginary voltage',
  omega: 'Speed', p: 'Real power', q: 'Reactive power', delta: 'Rotor angle',
  p1: 'Real power into from bus', q1: 'Reactive power into from bus', im1: 'Current magnitude at from bus',
  ir1: 'Real current into from bus', ii1: 'Imaginary current into from bus',
  p2: 'Real power into to bus', q2: 'Reactive power into to bus', im2: 'Current magnitude at to bus',
  ir2: 'Real current into to bus', ii2: 'Imaginary current into to bus',
};
export const outputLabel = (output: string) => derivedOutput(output)?.label ?? outputNames[output] ?? output;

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
    for (const derived of derivedOutputs) if (derived.collection === channel.element.collection) {
      const columns = derived.inputs.map(input => {
        const port = 'port' in input ? ports[input.port] : undefined;
        const element = 'port' in input ? typeof port === 'object' && port.collection === 'buses' ? port.id : '' : channel.element.id;
        return byElement.get(element)?.get(input.output);
      });
      if (columns.every(column => column !== undefined))
        channels.push({ ...channel, output: derived.output, unit: derived.unit, column: derivedColumn(derived.output, columns) });
    }
  }
  return channels;
}

/** A quantity never combines different units or bus/device scopes. */
export function quantitiesOf(channels: readonly Channel[]): Quantity[] {
  const quantities = new Map<string, Omit<Quantity, 'key' | 'channels'> & { channels: Channel[] }>();
  for (const channel of channels) {
    const { output, unit, element } = channel, key = JSON.stringify([element.collection, output, unit]);
    let quantity = quantities.get(key);
    if (!quantity) {
      quantity = { label: outputLabel(output), scope: element.collection === 'buses' ? 'Buses' : 'Devices', output, unit, channels: [] };
      quantities.set(key, quantity);
    }
    quantity.channels.push(channel);
  }
  return [...quantities].map(([key, quantity]) => ({ key, ...quantity }));
}
