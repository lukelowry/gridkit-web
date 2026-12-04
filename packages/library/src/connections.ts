import { freeze, type Bus, type Device, type Signal } from './case.js';
import type { ElementRecord, Connection } from './document.js';
import type { Models } from './models.js';
import type { ElementTarget } from './fields.js';

export interface PortDefinition {
  readonly label: string;
  readonly target: 'buses' | 'signals';
  readonly direction: 'in' | 'out' | 'both';
}
export type Ports = Readonly<Record<string, PortDefinition>>;

/** Bus signal ports have separate native input and output groups. Devices use one flat ports object. */
export function declaredPorts(target: ElementTarget, models: Models | null): Ports {
  const ports: Record<string, PortDefinition> = Object.create(null);
  if (target.collection === 'buses' && (target.class === 'SignalVoltageIn' || target.class === 'SignalVoltageOut')) {
    for (const name of ['vr', 'vi', 'ir', 'ii']) {
      const input = name.startsWith('v') === (target.class === 'SignalVoltageIn');
      ports[name] = { label: name, target: 'signals', direction: input ? 'in' : 'out' };
    }
  }
  if (target.collection === 'devices' && target.class) {
    const model = models?.get(target.class);
    if (model) {
      for (const field of model.buses) ports[field.name] = { label: field.description, target: 'buses', direction: 'both' };
      for (const field of model.inputs) ports[field.name] = { label: field.description, target: 'signals', direction: 'in' };
      for (const field of model.outputs) ports[field.name] = { label: field.description, target: 'signals', direction: 'out' };
    } else if (!models && target.class === 'Branch') {
      ports.bus1 = { label: 'From bus', target: 'buses', direction: 'both' };
      ports.bus2 = { label: 'To bus', target: 'buses', direction: 'both' };
    }
  }
  return freeze(ports);
}

export const portsOf = (row: ElementRecord): Readonly<Record<string, Connection>> =>
  row.ref.collection === 'signals' ? {} : row.value.ports as Readonly<Record<string, Connection>>;

export function readPorts(row: ElementRecord<'buses' | 'devices'>, definition: Ports) {
  const { ports: flat, ...value }: Record<string, unknown> = row.value;
  const ports: Record<string, number> = { ...flat as Record<string, number> };
  if (row.ref.collection === 'buses') for (const group of ['ports_in', 'ports_out'] as const) {
    const stored = value[group] as Record<string, number> | undefined;
    if (!stored) continue;
    const extra = { ...stored };
    for (const [name, number] of Object.entries(stored)) {
      if (definition[name]?.direction !== (group === 'ports_in' ? 'in' : 'out')) continue;
      if (!Number.isSafeInteger(number)) throw new Error(`Invalid connection: ${value.class}.${name}.`);
      ports[name] = number;
      delete extra[name];
    }
    if (Object.keys(extra).length) value[group] = extra;
    else delete value[group];
  }
  return { ...value, ports };
}

export function writePorts(row: ElementRecord, number: (connection: Connection) => number, definition: Ports) {
  if (row.ref.collection === 'signals') return row.value;
  const { ports: _ports, ...value }: Record<string, unknown> = row.value;
  if (row.ref.collection === 'devices') value.ports = {};
  for (const [name, connection] of Object.entries(portsOf(row))) {
    const direction: PortDefinition['direction'] | undefined = row.ref.collection === 'buses' ? definition[name]?.direction : undefined;
    const group = direction === 'in' ? 'ports_in' : direction === 'out' ? 'ports_out' : 'ports';
    value[group] = { ...value[group] as Record<string, number> | undefined, [name]: number(connection) };
  }
  return value as Bus | Device | Signal;
}
