import * as z from 'zod';
import type { FileIndex } from './case-file.js';
import { collections, freeze, type Bus, type Case, type Collection, type ElementRef, type Signal, type JsonObject } from './case.js';
import { Models } from './models.js';
import { portsOf, type NetworkModel, type Ports } from './connections.js';
import { FieldIndex, record, targetKey, targetOf, type ElementTarget, type FieldInfo, type FieldGroup } from './fields.js';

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
  readonly classLabel?: string;
}
export type CaseInfo = Pick<Case, 'header' | 'params'>;
const referenceSchema = z.object({ collection: z.enum(['buses', 'devices', 'signals']), id: z.string().min(1) });
// Read the network position supplied by the case.
const placementSchema = z.object({ network: z.tuple([z.number(), z.number()]).optional() });
// Read only what the UI uses; fields a later UI adds pass through unread.
const metadataSchema = z.object({
  id: z.string().min(1),
  placement: placementSchema.default({}),
  ports: z.record(z.string(), referenceSchema).optional(),
});

export const identifierOf = (collection: Collection, value: Elements[Collection] | NativeRow): string | number =>
  collection === 'buses' ? (value as Bus).number : collection === 'signals' ? (value as Signal).signal_id : (value as ConnectedDevice).id;

type NativeRow = Bus | Case['devices'][number] | Signal;
/** Element identities and source identifiers in file order, copied to the page as two columns. */
interface RowKeys {
  readonly ids: readonly string[];
  readonly nativeIds: readonly (string | number)[];
  readonly classes: ReadonlyMap<string, Uint32Array<ArrayBuffer>>;
}
export interface CaseKeys {
  readonly observed: readonly FieldGroup[];
  readonly info: CaseInfo;
  readonly keys: Record<Collection, RowKeys>;
}
export interface CaseFields {
  readonly targets: readonly ElementTarget[];
  readonly fields: ReadonlyMap<string, readonly FieldInfo[]>;
}

export interface RowAddress { readonly collection: Collection; readonly index: number }

export class CaseRows {
  #byId?: Map<string, RowAddress>;
  #identifiers = new Map<Collection, Map<string | number, number>>();

  constructor(readonly data: FileIndex, readonly read: (collection: Collection, index: number) => NativeRow) {}
  get byId() {
    if (this.#byId) return this.#byId;
    const index = new Map<string, RowAddress>();
    for (const collection of collections) this.data.keys[collection].ids.forEach((id, i) => {
      if (index.has(id)) throw new Error("Duplicate identity: " + id + ".");
      index.set(id, { collection, index: i });
    });
    return this.#byId = index;
  }
  identifiers(collection: Collection) {
    let ids = this.#identifiers.get(collection);
    if (!ids) {
      const index = new Map<string | number, number>();
      this.data.keys[collection].nativeIds.forEach((id, i) => index.set(id, index.has(id) ? -1 : i));
      this.#identifiers.set(collection, ids = index);
    }
    return ids;
  }
}

/** Worker and page views use the same row identities. */
export class CaseDocument {
  readonly #source: CaseRows;
  readonly #elements = new Map<string, ElementRecord>();
  readonly #rows: Partial<Record<Collection, readonly ElementRecord[]>> = {};
  #incoming: Map<string, Set<string>> | undefined;
  readonly #signalOutputs = new Map<string, number>();
  readonly #possibleOutputs = new Set<number>();
  #fields: FieldIndex | undefined;
  readonly #ports = new Map<string, Ports>();

  constructor(readonly network: NetworkModel, input: CaseRows, readonly models: Models = Models.empty, private readonly index?: CaseFields) {
    this.#source = input;
    if (index) {
      freeze(index.targets);
      for (const fields of index.fields.values()) freeze(fields);
    }
  }

  /** Rebuild only the model-dependent view, preserving file identities and the original row source. */
  withModels(models: Models, index?: CaseFields) {
    return new CaseDocument(this.network, this.#source, models, index);
  }

  get #schema() {
    return this.#fields ??= new FieldIndex(this);
  }
  get targets(): readonly ElementTarget[] { return this.index?.targets ?? this.#schema.targets(); }
  fields(target: ElementTarget) {
    return this.index ? this.index.fields.get(targetKey(target)) ?? this.#schema.fields(target) : this.#schema.fields(target);
  }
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
    } else ports = this.network.declaredPorts(target, this.models);
    this.#ports.set(key, ports);
    return ports;
  }
  #details: ReturnType<NetworkModel['detailsOf']> | undefined;
  get details() { return this.#details ??= freeze(this.network.detailsOf(this.info)); }
  get layout(): FileIndex { return this.#source.data; }
  get info(): CaseInfo { return this.#source.data.info; }
  get size(): number { return collections.reduce((n, c) => n + this.layout.keys[c].ids.length, 0); }
  address(id: string) { return this.#source.byId.get(id); }
  get(id: string): ElementRecord | undefined;
  get<C extends Collection>(ref: ElementRef<C>): ElementRecord<C> | undefined;
  get(ref: string | ElementRef): ElementRecord | undefined {
    const address = this.#source.byId.get(typeof ref === 'string' ? ref : ref.id);
    if (!address || (typeof ref !== 'string' && address.collection !== ref.collection)) return;
    return this.rowAt(address.collection, address.index);
  }
  /** File positions in the requested window, in table order. */
  *indices({ collection, class: kind }: ElementTarget, offset: number, limit: number) {
    const keys = this.layout.keys[collection];
    const members = kind === undefined ? undefined : keys.classes.get(kind);
    if (kind !== undefined && !members) return;
    const end = Math.min(members?.length ?? keys.ids.length, offset + limit);
    for (let i = offset; i < end; i++) yield members ? members[i]! : i;
  }
  rowAt(collection: Collection, index: number): ElementRecord {
    const id = this.layout.keys[collection].ids[index];
    if (id === undefined) throw new RangeError('Invalid case row.');
    const kept = this.#elements.get(id);
    if (kept) return kept;
    const original = this.#source.read(collection, index);
    const { $ui, ...value } = original;
    const meta = $ui === undefined ? undefined : metadataSchema.parse($ui);
    const placement: Partial<Record<Space, Position>> = meta?.placement.network ? { network: meta.placement.network } : {};
    const extension = record(value.extension);
    const x = extension?.longitude, y = extension?.latitude;
    if (typeof x === 'number' && typeof y === 'number' && Math.abs(x) <= 180 && Math.abs(y) <= 90) {
      placement.geographic = [x, y];
      const { longitude, latitude, ...rest } = extension!;
      Object.assign(value, { extension: rest });
    }
    const ref = { collection, id };
    let row: ElementRecord = { ref, placement, value: value as Elements[Collection] };
    if (collection !== 'signals') {
      const definition = this.ports(targetOf(row));
      const payload = this.network.readPorts(row as ElementRecord<'buses' | 'devices'>, definition);
      const ports = Object.fromEntries(Object.entries(payload.ports).map(([name, number]) => {
        const target = definition[name]?.target;
        const saved = meta?.ports?.[name], address = saved && this.#source.byId.get(saved.id);
        if (saved && address?.collection === saved.collection && (!target || saved.collection === target) &&
            this.#source.data.keys[saved.collection].nativeIds[address.index] === number) return [name, saved];
        return [name, (target && this.find(target, number)) ?? number];
      }));
      const classLabel = collection === 'buses' && this.network.busClasses.get(String(row.value.class));
      row = { ref, placement, ...classLabel && { classLabel }, value: { ...payload, ports } as Elements[Collection] };
    }
    this.#elements.set(id, row);
    return row;
  }
  rows<C extends Collection>(collection: C): readonly ElementRecord<C>[] {
    const rows = this.#rows[collection] ??= Object.freeze(this.#source.data.keys[collection].ids.map((_, index) => this.rowAt(collection, index)));
    return rows as readonly ElementRecord<C>[];
  }
  find<C extends Collection>(collection: C, identifier: string | number): ElementRef<C> | undefined {
    const index = this.#source.identifiers(collection).get(identifier);
    if (index !== undefined && index >= 0) return freeze({ collection, id: this.#source.data.keys[collection].ids[index]! });
  }
  hasDuplicateIdentifiers(collection: Collection) {
    return this.#source.identifiers(collection).size !== this.layout.keys[collection].ids.length;
  }
  identifierTaken(collection: Collection, identifier: string | number, except?: ElementRef): boolean {
    const index = this.#source.identifiers(collection).get(identifier);
    return index !== undefined && (index < 0 || this.#source.data.keys[collection].ids[index] !== except?.id);
  }
  #connections() {
    if (this.#incoming) return this.#incoming;
    this.#incoming = new Map();
    for (const collection of ['buses', 'devices'] as const) for (const row of this.rows(collection)) this.#indexConnections(row);
    return this.#incoming;
  }
  dependents(ref: ElementRef): readonly ElementRef[] {
    if (!this.get(ref)) return [];
    return [...this.#connections().get(ref.id) ?? []].map(id => this.#elements.get(id)!.ref);
  }
  /** A missing producer is inconclusive if an undeclared device has a port with this number. */
  signalOutputCount(signal: ElementRef): number | undefined {
    this.#connections();
    return this.#signalOutputs.get(signal.id) ?? (this.#possibleOutputs.has(this.number(signal)) ? undefined : 0);
  }
  number(connection: Connection): number {
    if (typeof connection === 'number') return connection;
    const address = this.#source.byId.get(connection.id);
    if (address?.collection !== connection.collection) throw new Error('A connection targets a missing element.');
    const number = this.#source.data.keys[address.collection].nativeIds[address.index];
    if (typeof number !== 'number') throw new Error('Connections must target a bus or signal.');
    return number;
  }
  #indexConnections(row: ElementRecord): void {
    const definitions = this.ports(targetOf(row));
    for (const [name, port] of Object.entries(portsOf(row))) {
      if (!definitions[name] && row.ref.collection === 'devices' && !this.models.get(String(row.value.class)) &&
          (typeof port === 'number' || port.collection === 'signals')) this.#possibleOutputs.add(this.number(port));
      if (typeof port === 'number') continue;
      const ids = this.#incoming!.get(port.id) ?? new Set<string>();
      ids.add(row.ref.id); this.#incoming!.set(port.id, ids);
      if (port.collection === 'signals' && definitions[name]?.direction === 'out')
        this.#signalOutputs.set(port.id, (this.#signalOutputs.get(port.id) ?? 0) + 1);
    }
  }
}
