import { createCase, freeze, type Bus, type Device, type Signal } from './case.js';
import { outputIds } from './recording.js';
import { branch, portsOf, type NetworkModel, type PortDefinition, type Ports } from './connections.js';
import type { Connection, ElementRecord } from './document.js';
import type { ElementTarget } from './fields.js';
import type { Models } from './models.js';

const busClasses: ReadonlyMap<string, string> = new Map([
  ['Bus', 'Bus'], ['BusInfinite', 'Infinite bus'],
  ['SignalVoltageIn', 'Voltage input bus'], ['SignalVoltageOut', 'Voltage output bus'],
]);

const busState = freeze([
  { name: 'Vr', units: 'p.u.', description: 'Voltage, real' },
  { name: 'Vi', units: 'p.u.', description: 'Voltage, imaginary' },
] as const);

const busMonitors = freeze([
  { name: 'Vr', units: 'p.u.', description: 'Real voltage' },
  { name: 'Vi', units: 'p.u.', description: 'Imaginary voltage' },
  { name: outputIds.voltage, units: 'p.u.', description: 'Voltage magnitude' },
  { name: outputIds.angle, units: 'rad', description: 'Voltage angle' },
] as const);

/** Bus signal ports have separate native input and output groups. Devices use one flat ports object. */
function declaredPorts(target: ElementTarget, models: Models): Ports {
  const ports: Record<string, PortDefinition> = Object.create(null);
  if (target.collection === 'buses' && (target.class === 'SignalVoltageIn' || target.class === 'SignalVoltageOut')) {
    for (const name of ['vr', 'vi', 'ir', 'ii']) {
      const input = name.startsWith('v') === (target.class === 'SignalVoltageIn');
      ports[name] = { label: name, target: 'signals', direction: input ? 'in' : 'out' };
    }
  }
  if (target.collection === 'devices' && target.class) {
    if (target.class === branch.target.class) {
      const [from, to] = branch.ports;
      ports[from] = { label: 'From bus', target: 'buses', direction: 'both' };
      ports[to] = { label: 'To bus', target: 'buses', direction: 'both' };
    }
    const model = models.get(target.class);
    if (model) {
      for (const field of model.buses) ports[field.name] = { label: field.description, target: 'buses', direction: 'both' };
      for (const field of model.inputs) ports[field.name] = { label: field.description, target: 'signals', direction: 'in' };
      for (const field of model.outputs) ports[field.name] = { label: field.description, target: 'signals', direction: 'out' };
    }
  }
  return freeze(ports);
}

function readPorts(row: ElementRecord<'buses' | 'devices'>, definition: Ports) {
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

export const network: NetworkModel = {
  createCase, busClasses, busState, busMonitors, declaredPorts, readPorts,
  detailsOf({ header, params }) {
    return {
      name: String(header.case_name), description: String(header.case_description), notes: String(header.case_comments),
      baseHz: Number(params.freq_base), baseVA: Number(params.va_base),
    };
  },
};
