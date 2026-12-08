import * as z from 'zod';
import { collections, freeze, freezeJson, type Bus, type Case, type CaseValue, type Collection, type ElementRef, type Signal, type JsonObject } from './case.js';
import type { Models } from './models.js';
import { declaredPorts, portsOf, readPorts, writePorts, type Ports } from './connections.js';
import { FieldIndex, record, targetKey, targetOf, type ElementTarget } from './fields.js';

export type Connection = ElementRef | number;
export interface ConnectedDevice {
  readonly class: string;
  readonly id: string;
  readonly ports: Readonly<Record<string, Connection>>;
  readonly params: JsonObject;
  readonly [key: string]: unknown;
}
export type ConnectedBus = Bus & { readonly ports: Readonly<Record<string, Connection>> };
export interface Elements { buses: ConnectedBus; devices: ConnectedDevice; signals: Signal }
export type Position = readonly [number, number];
export type Space = 'network' | 'geographic';
export type Placement = Readonly<Partial<Record<Space, Position>>>;
export interface ElementRecord<C extends Collection = Collection> {
  readonly ref: ElementRef<C>;
  readonly value: Elements[C];
  readonly placement: Placement;
}
export type CaseInfo = Pick<Case, 'header' | 'params'>;
const referenceSchema = z.object({ collection: z.enum(['buses', 'devices', 'signals']), id: z.string().min(1) });
// Persist only supported UI coordinates.
const placementSchema = z.object({ network: z.tuple([z.number(), z.number()]).optional() });
// Read only what the UI uses; fields a later UI adds pass through unread.
const metadataSchema = z.object({
  id: z.string().min(1),
  placement: placementSchema.default({}),
  ports: z.record(z.string(), referenceSchema).optional(),
});

const nativeId = (collection: Collection, value: Elements[Collection]): string | number =>
  collection === 'buses' ? (value as Bus).number : collection === 'signals' ? (value as Signal).signal_id : (value as ConnectedDevice).id;

/** An immutable imported case and the indexes used to inspect, render, and simulate it. */
export class CaseDocument {
  #elements = new Map<string, ElementRecord>();
  #order: Record<Collection, string[]> = { buses: [], devices: [], signals: [] };
  #identifiers: Record<Collection, Map<string | number, Set<string>>> = {
    buses: new Map(), devices: new Map(), signals: new Map(),
  };
  #incoming = new Map<string, Set<string>>();
  #signalOutputs = new Map<string, number>();
  #rows: Partial<Record<Collection, readonly ElementRecord[]>> = {};
  readonly #info: CaseInfo;
  readonly #extra: Readonly<Record<string, unknown>>;
  readonly #hasSignals: boolean;
  readonly #fields: FieldIndex;

  readonly #ports = new Map<string, Ports>();

  constructor(input: Case, readonly models: Models | null = null) {
    // A Case comes from parseCase/createCase or an immutable export. Share its validated data without exposing mutation operations.
    const source = freezeJson(input);
    const { header, params, buses, devices, signals, ...extra } = source;
    this.#extra = extra;
    this.#hasSignals = signals !== undefined;
    this.#info = freeze({ header: source.header, params: source.params });
    const savedPorts = new Map<string, Readonly<Record<string, ElementRef>>>();
    const used = new Set<string>();
    for (const collection of collections) {
      for (const value of source[collection] ?? []) {
        const saved = value.$ui;
        const meta = saved === undefined ? undefined : metadataSchema.parse(saved);
        const id = meta?.id ?? crypto.randomUUID();
        if (used.has(id)) throw new Error(`Duplicate identity: ${id}.`);
        used.add(id);
        const ref = freeze({ collection, id });
        let payload = value;
        if (saved !== undefined) { const { $ui: _metadata, ...original } = value; payload = original; }
        const placement: Partial<Record<Space, Position>> = meta?.placement.network ? { network: meta.placement.network } : {};
        const extension = record(payload.extension);
        const x = extension?.longitude, y = extension?.latitude;
        if (typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90) {
          placement.geographic = [x, y];
          const { longitude: _x, latitude: _y, ...rest } = extension!;
          payload = { ...payload, extension: rest };
        }
        if (placement.geographic && payload.extension !== undefined && !record(payload.extension)) throw new Error('Geographic placement requires an object extension.');
        const element: ElementRecord = freeze({ ref, value: payload as Elements[Collection], placement });
        this.#elements.set(id, element);
        this.#order[collection].push(id);
        this.#indexIdentifier(element);
        if (meta?.ports) savedPorts.set(id, meta.ports);
      }
    }
    for (const collection of ['buses', 'devices'] as const) for (const row of this.rows(collection)) {
      const definition = this.ports(targetOf(row));
      const payload = readPorts(row, definition);
      const ports = Object.fromEntries(Object.entries(payload.ports).map(([port, number]) => {
        const saved = savedPorts.get(row.ref.id)?.[port];
        const target = saved && this.get(saved);
        const kind = definition[port]?.target;
        // Reject stale metadata after an external edit; preserve unresolved/native values.
        const restored = target && (!kind || target.ref.collection === kind)
          && nativeId(target.ref.collection, target.value) === number ? target.ref : undefined;
        const resolved = kind ? this.find(kind, number as number) : undefined;
        return [port, restored ?? resolved ?? number];
      }));
      const next = freeze({ ...row, value: { ...payload, ports } } as ElementRecord);
      this.#elements.set(row.ref.id, next);
      this.#indexConnections(next);
    }
    // The connection pass replaced row records; public collection arrays hold the resolved records.
    this.#rows = {};
    this.#fields = new FieldIndex(this.#elements.values(), this);
  }

  get targets(): readonly ElementTarget[] { return this.#fields.targets(); }
  fields(target: ElementTarget) { return this.#fields.fields(target); }
  ports(target: ElementTarget): Ports {
    const key = targetKey(target);
    let ports = this.#ports.get(key);
    if (ports) return ports;
    if (target.collection === 'buses' && target.class === undefined) {
      const shared: Record<string, Ports[string]> = Object.create(null);
      for (const bus of this.targets) if (bus.collection === 'buses') {
        for (const [name, port] of Object.entries(this.ports(bus))) {
          const previous = shared[name];
          shared[name] = previous && previous.direction !== port.direction ? { ...port, direction: 'both' } : port;
        }
      }
      ports = freeze(shared);
    } else ports = declaredPorts(target, this.models);
    this.#ports.set(key, ports);
    return ports;
  }
  get info(): CaseInfo { return this.#info; }
  get size(): number { return this.#elements.size; }
  get<C extends Collection>(ref: ElementRef<C>): ElementRecord<C> | undefined {
    const row = this.#elements.get(ref.id);
    return row?.ref.collection === ref.collection ? row as ElementRecord<C> : undefined;
  }
  rows<C extends Collection>(collection: C): readonly ElementRecord<C>[] {
    const kept = this.#rows[collection];
    if (kept) return kept as readonly ElementRecord<C>[];
    const rows: ElementRecord<C>[] = [];
    for (const id of this.#order[collection]) {
      const row = this.#elements.get(id);
      if (row) rows.push(row as ElementRecord<C>);
    }
    this.#rows[collection] = Object.freeze(rows);
    return rows;
  }
  find<C extends Collection>(collection: C, identifier: string | number): ElementRef<C> | undefined {
    const ids = this.#identifiers[collection].get(identifier);
    if (ids?.size !== 1) return undefined;
    return this.#elements.get(ids.values().next().value!)!.ref as ElementRef<C>;
  }
  identifierTaken(collection: Collection, identifier: string | number, except?: ElementRef): boolean {
    const ids = this.#identifiers[collection].get(identifier);
    return !!ids && (ids.size > 1 || !except || !ids.has(except.id));
  }
  /** Uses the incoming-reference index; cost is proportional to this element's connections. */
  dependents(ref: ElementRef): readonly ElementRef[] {
    if (!this.get(ref)) return [];
    return [...(this.#incoming.get(ref.id) ?? [])].map(id => this.#elements.get(id)!.ref);
  }
  signalOutputCount(signal: ElementRef): number { return this.#signalOutputs.get(signal.id) ?? 0; }
  /** Human-facing/file representation of a connection, never used as internal identity. */
  number(connection: Connection): number {
    if (typeof connection === 'number') return connection;
    const target = this.get(connection);
    if (!target) throw new Error('A connection targets a missing element.');
    const value = nativeId(target.ref.collection, target.value);
    if (typeof value !== 'number') throw new Error('Connections must target a bus or signal.');
    return value;
  }
  export(): Case {
    const rows = <C extends Collection>(collection: C) => this.rows(collection).map(row => {
      const ports = portsOf(row);
      const references = Object.fromEntries(Object.entries(ports).filter(([, value]) => typeof value !== 'number'));
      const extension = record(row.value.extension);
      const { geographic, ...placement } = row.placement;
      // This validated row keeps its collection when UI references become native port numbers.
      const native = writePorts(row, connection => this.number(connection), this.ports(targetOf(row))) as NonNullable<CaseValue[C]>[number];
      const value = {
        ...native,
        $ui: {
          id: row.ref.id,
          ...(Object.keys(placement).length ? { placement } : {}),
          ...(Object.keys(references).length ? { ports: references } : {}),
        },
      };
      // Geographic placement is the case's own data, unlike network placement.
      if (geographic) Object.assign(value, { extension: { ...extension,
        longitude: geographic[0], latitude: geographic[1],
      } });
      return value;
    });
    const value: CaseValue = { ...this.#extra, ...this.#info, buses: rows('buses'), devices: rows('devices'),
      ...(this.#hasSignals || this.rows('signals').length ? { signals: rows('signals') } : {}),
    };
    // Rows and metadata were validated on import; exporting only restores their native representation.
    return freeze(value) as Case;
  }

  #indexIdentifier(row: ElementRecord): void {
    const index = this.#identifiers[row.ref.collection], key = nativeId(row.ref.collection, row.value);
    const ids = index.get(key) ?? new Set<string>();
    ids.add(row.ref.id); index.set(key, ids);
  }
  #indexConnections(row: ElementRecord): void {
    const definitions = this.ports(targetOf(row));
    for (const [name, port] of Object.entries(portsOf(row))) {
      if (typeof port === 'number') continue;
      const ids = this.#incoming.get(port.id) ?? new Set<string>();
      ids.add(row.ref.id); this.#incoming.set(port.id, ids);
      if (port.collection === 'signals' && definitions[name]?.direction === 'out')
        this.#signalOutputs.set(port.id, (this.#signalOutputs.get(port.id) ?? 0) + 1);
    }
  }
}
