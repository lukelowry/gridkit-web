import * as z from 'zod';
import { collections, freeze, freezeJson, type Bus, type Case, type Collection, type ElementRef, type Signal, type JsonObject } from './case.js';
import type { Models } from './models.js';
import { portsOf, type NetworkModel, type Ports } from './connections.js';
import { FieldIndex, record, targetKey, targetOf, type ElementTarget, type FieldInfo } from './fields.js';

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
interface RowKeys { readonly ids: readonly string[]; readonly nativeIds: readonly (string | number)[] }
export interface CaseKeys {
  readonly info: CaseInfo;
  readonly keys: Record<Collection, RowKeys>;
}
export interface CaseFields {
  readonly targets: readonly ElementTarget[];
  readonly fields: ReadonlyMap<string, readonly FieldInfo[]>;
}

export class CaseRows {
  readonly byId = new Map<string, { collection: Collection; index: number }>();
  readonly identifiers: Record<Collection, Map<string | number, number>> = { buses: new Map(), signals: new Map(), devices: new Map() };

  constructor(readonly data: CaseKeys, readonly read: (collection: Collection, index: number) => NativeRow) {
    for (const collection of collections) {
      const identifiers = this.identifiers[collection];
      const keys = data.keys[collection];
      keys.ids.forEach((id, index) => {
        const identifier = keys.nativeIds[index]!;
        if (this.byId.has(id)) throw new Error("Duplicate identity: " + id + ".");
        this.byId.set(id, { collection, index });
        identifiers.set(identifier, identifiers.has(identifier) ? -1 : index);
      });
    }
  }
  static from(input: Case) {
    const value = freezeJson(input);
    const { header, params } = value;
    const keys = (collection: Collection): RowKeys => {
      const ids: string[] = [], nativeIds: (string | number)[] = [];
      for (const row of value[collection] ?? []) {
        ids.push(row.$ui === undefined ? crypto.randomUUID() : metadataSchema.parse(row.$ui).id);
        nativeIds.push(identifierOf(collection, row));
      }
      return { ids, nativeIds };
    };
    return new CaseRows({ info: { header, params },
      keys: { buses: keys('buses'), devices: keys('devices'), signals: keys('signals') } },
      (collection, index) => value[collection]![index]!);
  }
}

/** An immutable imported case. All views share native rows and identities across model definitions. */
export class IndexedCase {
  readonly #source: CaseRows;
  readonly #elements = new Map<string, ElementRecord>();
  readonly #rows: Partial<Record<Collection, readonly ElementRecord[]>> = {};
  #incoming: Map<string, Set<string>> | undefined;
  readonly #signalOutputs = new Map<string, number>();
  #fields: FieldIndex | undefined;
  readonly #ports = new Map<string, Ports>();

  constructor(readonly network: NetworkModel, input: Case | CaseRows | IndexedCase, readonly models: Models | null = null, private readonly index?: CaseFields) {
    if (input instanceof IndexedCase) {
      this.#source = input.#source;
      if (index) return;
      // Only device ports are interpreted by the solver's model metadata. Keep all unaffected records.
      const changed = new Set(input.targets.filter(target => target.collection === 'devices' &&
        JSON.stringify(input.ports(target)) !== JSON.stringify(this.ports(target))).map(target => target.class));
      for (const collection of collections) {
        const next = input.rows(collection).map(row => {
          if (collection === 'devices' && changed.has(String(row.value.class))) return this.#row(collection, this.#source.byId.get(row.ref.id)!.index);
          this.#elements.set(row.ref.id, row);
          return row;
        });
        this.#rows[collection] = Object.freeze(next);
      }
      this.#fields = new FieldIndex(input.#schema, this);
      return;
    }
    this.#source = input instanceof CaseRows ? input : CaseRows.from(input);
    // Validate saved connections and native bus port groups at the import boundary.
    if (!index) for (const collection of collections) this.rows(collection);
  }

  withModels(models: Models | null): CaseDocument {
    return models === this.models ? this : new IndexedCase(this.network, this, models);
  }

  get #schema() {
    return this.#fields ??= new FieldIndex(this.#elements.values(), this);
  }
  get targets(): readonly ElementTarget[] { return this.index?.targets ?? this.#schema.targets(); }
  fields(target: ElementTarget) {
    return this.index ? this.index.fields.get(targetKey(target)) ?? new FieldIndex([], this).fields(target) : this.#schema.fields(target);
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
  get info(): CaseInfo { return this.#source.data.info; }
  get size(): number { return this.#source.byId.size; }
  get(id: string): ElementRecord | undefined;
  get<C extends Collection>(ref: ElementRef<C>): ElementRecord<C> | undefined;
  get(ref: string | ElementRef): ElementRecord | undefined {
    const address = this.#source.byId.get(typeof ref === 'string' ? ref : ref.id);
    if (!address || (typeof ref !== 'string' && address.collection !== ref.collection)) return;
    return this.#row(address.collection, address.index);
  }
  #row(collection: Collection, index: number): ElementRecord {
    const id = this.#source.data.keys[collection].ids[index]!;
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
    this.#elements.set(id, freeze(row));
    return row;
  }
  rows<C extends Collection>(collection: C): readonly ElementRecord<C>[] {
    const rows = this.#rows[collection] ??= Object.freeze(this.#source.data.keys[collection].ids.map((_, index) => this.#row(collection, index)));
    return rows as readonly ElementRecord<C>[];
  }
  find<C extends Collection>(collection: C, identifier: string | number): ElementRef<C> | undefined {
    const index = this.#source.identifiers[collection].get(identifier);
    if (index !== undefined && index >= 0) return freeze({ collection, id: this.#source.data.keys[collection].ids[index]! });
  }
  identifierTaken(collection: Collection, identifier: string | number, except?: ElementRef): boolean {
    const index = this.#source.identifiers[collection].get(identifier);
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
  signalOutputCount(signal: ElementRef): number { this.#connections(); return this.#signalOutputs.get(signal.id) ?? 0; }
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
      if (typeof port === 'number') continue;
      const ids = this.#incoming!.get(port.id) ?? new Set<string>();
      ids.add(row.ref.id); this.#incoming!.set(port.id, ids);
      if (port.collection === 'signals' && definitions[name]?.direction === 'out')
        this.#signalOutputs.set(port.id, (this.#signalOutputs.get(port.id) ?? 0) + 1);
    }
  }
}

/** Public construction takes a validated case and its solver metadata. */
export type CaseDocument = IndexedCase;
export const CaseDocument: new (network: NetworkModel, input: Case, models?: Models | null) => CaseDocument = IndexedCase;
