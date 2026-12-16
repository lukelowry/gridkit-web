import type { Case, Details } from './case.js';
import type { ElementRecord, Connection } from './document.js';
import type { Models } from './models.js';
import type { ElementTarget } from './fields.js';

export interface PortDefinition {
  readonly label: string;
  readonly target: 'buses' | 'signals';
  readonly direction: 'in' | 'out' | 'both';
}
export type Ports = Readonly<Record<string, PortDefinition>>;

type Quantity = { readonly name: string; readonly description: string; readonly units: string };

/** Two-terminal lines use these endpoints in the shared in-memory network. */
export const branch = {
  target: { collection: 'devices', class: 'Branch' },
  ports: ['bus1', 'bus2'],
  matches: (row: ElementRecord): boolean => row.ref.collection === 'devices' && row.value.class === branch.target.class,
} as const;

export const nominalVoltage = 'params.kv';

/** The network's bus types and the connections a network can display before or after solving. */
export interface NetworkModel {
  createCase(): Case;
  detailsOf(info: Pick<Case, 'header' | 'params'>): Details;
  readonly busClasses: ReadonlyMap<string, string>;
  readonly busState: readonly Quantity[];
  readonly busMonitors: readonly Quantity[];
  declaredPorts(target: ElementTarget, models: Models): Ports;
  readPorts(row: ElementRecord<'buses' | 'devices'>, definition: Ports): Record<string, unknown> & { ports: Record<string, number> };
}

export const portsOf = (row: ElementRecord): Readonly<Record<string, Connection>> =>
  row.ref.collection === 'signals' ? {} : row.value.ports as Readonly<Record<string, Connection>>;
