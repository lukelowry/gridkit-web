import * as z from 'zod';
import type { Bus, Case, FileIndex, Signal } from './case-file.js';
import {
  collections, fieldReader, portsOf, rowsByIdentifier, targetKey, targetOf,
  type Collection, type Connection, type ElementRecord, type ElementRef, type ElementTarget, type Position, type Space,
} from './elements.js';
import { FieldIndex, type FieldGroup } from './fields.js';
import { freeze, record } from './json.js';
import { unpack } from './messagepack.js';
import { Models } from './models.js';
import { busClasses, declaredPorts, detailsOf, readPorts, type Ports } from './network.js';

type CaseInfo = Pick<Case, 'header' | 'params'>;
const referenceSchema = z.object({ collection: z.enum(['buses', 'devices', 'signals']), id: z.string().min(1) });
// Read the network position supplied by the case.
const placementSchema = z.object({ network: z.tuple([z.number(), z.number()]).optional() });
// Read only what the UI uses; fields a later UI adds pass through unread.
const metadataSchema = z.object({
  id: z.string().min(1),
  placement: placementSchema.default({}),
  ports: z.record(z.string(), referenceSchema).optional(),
});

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
export interface RowAddress { readonly collection: Collection; readonly index: number }

/** The file's rows and the maps to them, shared by a document and the one that replaces it for other models. */
class Rows {
  #byId?: Map<string, RowAddress>;
  #identifiers = new Map<Collection, Map<string | number, number>>();
  #classes = new Map<Collection, readonly string[]>();
  constructor(readonly file: FileIndex) {}
  get byId() {
    if (this.#byId) return this.#byId;
    const index = new Map<string, RowAddress>();
    for (const collection of collections) this.file.keys[collection].ids.forEach((id, i) => {
      if (index.has(id)) throw new Error('Duplicate identity: ' + id + '.');
      index.set(id, { collection, index: i });
    });
    return this.#byId = index;
  }
  identifiers(collection: Collection) {
    let ids = this.#identifiers.get(collection);
    if (!ids) this.#identifiers.set(collection, ids = rowsByIdentifier(this.file.keys[collection].nativeIds));
    return ids;
  }
  classes(collection: Collection) {
    let classes = this.#classes.get(collection);
    if (!classes) {
      const own: string[] = new Array(this.file.keys[collection].ids.length);
      for (const [kind, rows] of this.file.keys[collection].classes) for (const row of rows) own[row] = kind;
      this.#classes.set(collection, classes = own);
    }
    return classes;
  }
  read(collection: Collection, index: number): NativeRow {
    const { bytes, offsets } = this.file;
    return unpack(bytes.subarray(offsets[collection][index], offsets[collection][index + 1]));
  }
}

/** Reads an indexed case, on the page and in its worker alike. */
export class CaseDocument {
  readonly #file: FileIndex;
  readonly #elements = new Map<string, ElementRecord>();
  readonly #rows: Partial<Record<Collection, readonly ElementRecord[]>> = {};
  #connected = false;
  readonly #signalOutputs = new Map<string, number>();
  readonly #possibleOutputs = new Set<number>();
  #fields: FieldIndex | undefined;
  readonly #ports = new Map<string, Ports>();

  constructor(file: FileIndex, readonly models: Models = Models.empty, private readonly source = new Rows(file)) {
    this.#file = file;
    freeze(file.info);
  }

  /** The same rows, read with other models. */
  withModels(models: Models) { return new CaseDocument(this.#file, models, this.source); }

  get #schema() {
    return this.#fields ??= new FieldIndex(this, this.#file.observed);
  }
  get targets(): readonly ElementTarget[] { return this.#schema.targets(); }
  fields(target: ElementTarget) { return this.#schema.fields(target); }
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
  #details: ReturnType<typeof detailsOf> | undefined;
  get details() { return this.#details ??= freeze(detailsOf(this.info)); }
  get info(): CaseInfo { return this.#file.info; }

  // Columns of the whole case, in file order.
  ids(collection: Collection) { return this.#file.keys[collection].ids; }
  /** The number or ID GridKit knows each element by. */
  identifiers(collection: Collection) { return this.#file.keys[collection].nativeIds; }
  names(collection: Collection) { return this.#file.names[collection]; }
  classes(collection: Collection) { return this.source.classes(collection); }
  /** The buses' coordinate or nominal voltage `field`, NaN where a bus has none; undefined for any other. */
  busColumn(field: string): Float64Array | undefined {
    return Object.hasOwn(this.#file.coordinates, field) ? this.#file.coordinates[field] : undefined;
  }
  /** The rows of the buses each branch joins, in branch order, past every row where one is missing. */
  get ends() { const { from, to } = this.#file; return { from, to }; }
  /** Whether the case places any bus on the earth. */
  get geographic() { return this.busColumn('placement.geographic.longitude')!.some(Number.isFinite); }

  address(id: string) { return this.source.byId.get(id); }
  get(id: string): ElementRecord | undefined;
  get<C extends Collection>(ref: ElementRef<C>): ElementRecord<C> | undefined;
  get(ref: string | ElementRef): ElementRecord | undefined {
    const address = this.source.byId.get(typeof ref === 'string' ? ref : ref.id);
    if (!address || (typeof ref !== 'string' && address.collection !== ref.collection)) return;
    return this.rowAt(address.collection, address.index);
  }
  /** The rows of a class, in file order; undefined for a whole collection. */
  members({ collection, class: kind }: ElementTarget) {
    return kind === undefined ? undefined : this.#file.keys[collection].classes.get(kind) ?? new Uint32Array();
  }
  count(target: ElementTarget) { return (this.members(target) ?? this.ids(target.collection)).length; }
  /** File positions in the requested window, in table order. */
  *indices(target: ElementTarget, offset = 0, limit = Infinity) {
    const members = this.members(target), end = Math.min(this.count(target), offset + limit);
    for (let i = offset; i < end; i++) yield members ? members[i]! : i;
  }
  /** Reads one field of any row, for a whole column at little more than its rows cost. */
  reader(collection: Collection, field: string): (index: number) => unknown {
    const read = fieldReader(field);
    return index => read(this.rowAt(collection, index));
  }
  rowAt(collection: Collection, index: number): ElementRecord {
    const id = this.ids(collection)[index];
    if (id === undefined) throw new RangeError('Invalid case row.');
    const kept = this.#elements.get(id);
    if (kept) return kept;
    const original = this.source.read(collection, index);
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
    let row: ElementRecord = { ref, placement, value: value as ElementRecord['value'] };
    if (collection !== 'signals') {
      const definition = this.ports(targetOf(row));
      const payload = readPorts(row as ElementRecord<'buses' | 'devices'>, definition);
      const ports = Object.fromEntries(Object.entries(payload.ports).map(([name, number]) => {
        const target = definition[name]?.target;
        const saved = meta?.ports?.[name], address = saved && this.source.byId.get(saved.id);
        if (saved && address?.collection === saved.collection && (!target || saved.collection === target) &&
            this.identifiers(saved.collection)[address.index] === number) return [name, saved];
        return [name, (target && this.find(target, number)) ?? number];
      }));
      const classLabel = collection === 'buses' && busClasses.get(String(row.value.class));
      row = { ref, placement, ...classLabel && { classLabel }, value: { ...payload, ports } as ElementRecord['value'] };
    }
    this.#elements.set(id, row);
    return row;
  }
  rows<C extends Collection>(collection: C): readonly ElementRecord<C>[] {
    const rows = this.#rows[collection] ??= Object.freeze(this.ids(collection).map((_, index) => this.rowAt(collection, index)));
    return rows as readonly ElementRecord<C>[];
  }
  /** Row in file order, or -1 for a duplicate native identifier. */
  nativeIndex(collection: Collection, identifier: string | number) {
    return this.source.identifiers(collection).get(identifier);
  }
  find<C extends Collection>(collection: C, identifier: string | number): ElementRef<C> | undefined {
    const index = this.nativeIndex(collection, identifier);
    if (index !== undefined && index >= 0) return freeze({ collection, id: this.ids(collection)[index]! });
  }
  hasDuplicateIdentifiers(collection: Collection) {
    return this.source.identifiers(collection).size !== this.ids(collection).length;
  }
  identifierTaken(collection: Collection, identifier: string | number, except?: ElementRef): boolean {
    const index = this.source.identifiers(collection).get(identifier);
    return index !== undefined && (index < 0 || this.ids(collection)[index] !== except?.id);
  }
  #connections() {
    if (this.#connected) return;
    this.#connected = true;
    for (const collection of ['buses', 'devices'] as const) for (const row of this.rows(collection)) this.#indexConnections(row);
  }
  /** A missing producer is inconclusive if an undeclared device has a port with this number. */
  signalOutputCount(signal: ElementRef): number | undefined {
    this.#connections();
    return this.#signalOutputs.get(signal.id) ?? (this.#possibleOutputs.has(this.number(signal)) ? undefined : 0);
  }
  number(connection: Connection): number {
    if (typeof connection === 'number') return connection;
    const address = this.source.byId.get(connection.id);
    if (address?.collection !== connection.collection) throw new Error('A connection targets a missing element.');
    const number = this.identifiers(address.collection)[address.index];
    if (typeof number !== 'number') throw new Error('Connections must target a bus or signal.');
    return number;
  }
  #indexConnections(row: ElementRecord): void {
    const definitions = this.ports(targetOf(row));
    for (const [name, port] of Object.entries(portsOf(row))) {
      if (!definitions[name] && row.ref.collection === 'devices' && !this.models.get(String(row.value.class)) &&
          (typeof port === 'number' || port.collection === 'signals')) this.#possibleOutputs.add(this.number(port));
      if (typeof port === 'number') continue;
      if (port.collection === 'signals' && definitions[name]?.direction === 'out')
        this.#signalOutputs.set(port.id, (this.#signalOutputs.get(port.id) ?? 0) + 1);
    }
  }
}
