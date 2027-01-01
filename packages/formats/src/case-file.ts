import type { CaseKeys } from './document.js';
import { identifiers, rowsByIdentifier, type Collection } from './elements.js';
import { observe, type FieldGroup, type Observed } from './fields.js';
import { record, type JsonObject } from './json.js';
import { Reader, type Bytes } from './messagepack.js';
import { branch, nominalVoltage, terminal } from './network.js';

/** The GridKit case format. */
export interface Bus extends JsonObject {
  readonly number: number;
  readonly class: string;
  readonly name: string;
  readonly params: JsonObject;
}
export interface Device extends JsonObject {
  readonly id: string;
  readonly class: string;
  readonly ports: Readonly<Record<string, number>>;
  readonly params: JsonObject;
}
export interface Signal extends JsonObject {
  readonly signal_id: number;
  readonly name: string;
}
export interface Case extends JsonObject {
  readonly header: JsonObject;
  readonly params: JsonObject;
  readonly buses: readonly Bus[];
  readonly devices: readonly Device[];
  readonly signals?: readonly Signal[] | undefined;
}

export interface Details {
  readonly name: string;
  readonly description: string;
  readonly notes: string;
  readonly baseHz: number;
  readonly baseVA: number;
}

/** The rows of the two buses each device of a class joins, in the class's order, past every row where one is missing. */
export interface Ends {
  readonly from: Uint32Array;
  readonly to: Uint32Array;
}

/** What opening a case reads of its file, to give a `CaseDocument` in any thread. Its rows stay packed, each found by its offset. */
export interface FileIndex extends CaseKeys {
  bytes: Bytes;
  offsets: Record<Collection, Uint32Array>;
  names: Record<Collection, (string | null)[]>;
  coordinates: Record<string, Float64Array>;
  /** By class, for the classes whose devices join two buses. */
  ends: ReadonlyMap<string, Ends>;
  /** The row of the bus each device is at, by class, for the classes whose devices are at one. */
  terminals: ReadonlyMap<string, Uint32Array>;
}

const [longitude, latitude, x, y] = ['geographic.longitude', 'geographic.latitude', 'network.x', 'network.y'].map(axis => 'placement.' + axis) as
  [string, string, string, string];
const kv = nominalVoltage.slice('params.'.length);

/** The rows of one class, and what their fields hold. `texts` are the values its text parameters take. */
interface ClassRows {
  readonly rows: number[];
  readonly own: Map<string, Observed>;
  readonly ports: Map<string, Observed>;
  readonly params: Map<string, Observed>;
  readonly texts: Map<string, Set<string>>;
  /** The numbers of the two buses each row joins, in turn. */
  readonly ends: number[];
  readonly terminals: number[];
}
interface Section {
  readonly offsets: Uint32Array;
  readonly nativeIds: (string | number)[];
  readonly names: (string | null)[];
  /** The identities the file supplies, by row. */
  readonly supplied: Map<number, string>;
  readonly classes: Map<string, ClassRows>;
  readonly coordinates: Record<string, Float64Array>;
}

function indexRows(reader: Reader, collection: Collection): Section {
  const count = reader.list(), identifier = identifiers[collection], columns = collection === 'buses' ? [longitude, latitude, x, y, nominalVoltage] : [];
  const section: Section = { offsets: new Uint32Array(count + 1), nativeIds: [], names: [], supplied: new Map(), classes: new Map(),
    coordinates: Object.fromEntries(columns.map(name => [name, new Float64Array(count).fill(NaN)])) };
  const { offsets, nativeIds, names, supplied, classes, coordinates } = section;
  let row = 0;

  function place(own: ClassRows['own'], axes: readonly [string, string], point: readonly [number, number]) {
    axes.forEach((axis, i) => {
      observe(own, axis, 'number');
      if (coordinates[axis]) coordinates[axis][row] = point[i]!;
    });
  }

  try {
    for (; row < count; row++) {
      let kind = collection === 'signals' ? 'Signal' : '', name: string | null = null, params = 0, extension = 0;
      let ui: { id?: unknown; placement?: unknown } | undefined;
      const ports: number[] = [];
      offsets[row] = reader.at;
      for (let n = reader.map(); n > 0; n--) {
        const key = reader.key();
        if (key === 'class') kind = reader.key();
        else if (key === identifier) nativeIds[row] = collection === 'devices' ? reader.text() : reader.number();
        else if (key === 'name' && reader.kind() === 'text') name = reader.text();
        else if (key === '$ui') ui = reader.value();
        else {
          // A row's class can follow its fields, which are counted by class.
          if (key === 'params') params = reader.at;
          else if (key === 'extension') extension = reader.at;
          else if (key === 'ports' || key === 'ports_in' || key === 'ports_out') ports.push(reader.at);
          reader.skip();
        }
      }
      const next = reader.at, id = nativeIds[row];
      if (id === undefined || Number.isNaN(id)) throw new Error(`Expected ${identifier}.`);
      if (!kind) throw new Error('Expected class.');
      let group = classes.get(kind);
      if (!group) classes.set(kind, group = { rows: [], own: new Map(), ports: new Map(), params: new Map(), texts: new Map(), ends: [], terminals: [] });
      group.rows.push(row);
      names.push(name);
      if (name !== null) observe(group.own, 'name', 'text');

      const first = (group.rows.length - 1) * 2;
      for (const at of ports) {
        reader.at = at;
        for (let n = reader.map(); n > 0; n--) {
          const port = reader.key(), end = branch.ports.indexOf(port as 'bus1');
          observe(group.ports, port, 'reference');
          if (end >= 0) group.ends[first + end] = reader.number();
          else if (port === terminal) group.terminals[group.rows.length - 1] = reader.number();
          else reader.skip();
        }
      }
      if (params) {
        reader.at = params;
        for (let n = reader.map(); n > 0; n--) {
          const param = reader.key(), held = reader.kind();
          observe(group.params, param, held);
          if (held === 'text') {
            let texts = group.texts.get(param);
            if (!texts) group.texts.set(param, texts = new Set());
            texts.add(reader.text());
          } else if (param === kv && coordinates[nominalVoltage]) coordinates[nominalVoltage][row] = reader.number();
          else reader.skip();
        }
      }
      if (extension) {
        reader.at = extension;
        let east = NaN, north = NaN;
        if (reader.isMap) for (let n = reader.map(); n > 0; n--) {
          const key = reader.key();
          if (key === 'longitude') east = reader.number();
          else if (key === 'latitude') north = reader.number();
          else reader.skip();
        }
        if (Math.abs(east) <= 180 && Math.abs(north) <= 90) place(group.own, [longitude, latitude], [east, north]);
      }
      if (ui) {
        if (typeof ui.id !== 'string' || !ui.id) throw new Error('Expected $ui.id.');
        supplied.set(row, ui.id);
        const point = record(ui.placement)?.network;
        if (Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)) place(group.own, [x, y], point as [number, number]);
      }
      reader.at = next;
    }
  } catch (cause) {
    throw new Error(`${collection}[${row}]: ${(cause as Error).message}`, { cause });
  }
  offsets[count] = reader.at;
  return section;
}

/** The fields of a class. Every row has the first few. */
function fieldsOf(collection: Collection, { rows, own, ports, params, texts }: ClassRows): Record<string, Observed> {
  const all = (kind: Observed['kind']) => ({ kind, present: rows.length });
  return {
    uuid: all('text'), [identifiers[collection]]: all(collection === 'devices' ? 'text' : 'number'),
    ...collection !== 'signals' && { class: all('text') }, ...collection === 'buses' && { displayLabel: all('text') },
    ...Object.fromEntries(own),
    ...Object.fromEntries(Array.from(ports, ([name, field]) => ['ports.' + name, field])),
    ...Object.fromEntries(Array.from(params, ([name, field]) => {
      const categories = texts.get(name);
      return ['params.' + name, categories ? { ...field, categories: [...categories].sort() } : field];
    })),
  };
}

/** Reads a case in one pass, without unpacking its rows. */
export function indexCase(bytes: Bytes): FileIndex {
  const reader = new Reader(bytes), sections: Partial<Record<Collection, Section>> = {};
  const info: Record<string, unknown> = {};
  for (let n = reader.map(); n > 0; n--) {
    const key = reader.key();
    if (key === 'buses' || key === 'devices' || key === 'signals') sections[key] = indexRows(reader, key);
    else if (key === 'header' || key === 'params') info[key] = reader.value();
    else reader.skip();
  }
  reader.end();
  for (const key of ['header', 'params']) if (!record(info[key])) throw new Error(`Expected ${key}.`);
  // A case can do without signals.
  sections.signals ??= indexRows(new Reader(Uint8Array.of(0x90)), 'signals');
  const { buses, devices, signals } = sections;
  if (!buses || !devices) throw new Error(`Expected ${buses ? 'devices' : 'buses'}.`);

  const supplied = new Set<string>();
  for (const section of [buses, devices, signals]) for (const id of section.supplied.values()) {
    if (supplied.has(id)) throw new Error(`Duplicate identity: ${id}.`);
    supplied.add(id);
  }
  const observed: FieldGroup[] = [];
  function rowsOf(collection: Collection, { nativeIds, supplied: own, classes }: Section) {
    let made = 0;
    const ids = nativeIds.map((_, row) => {
      let id = own.get(row);
      if (id === undefined) do id = collection[0]! + made++; while (supplied.has(id));
      return id;
    });
    for (const [name, group] of classes)
      observed.push({ target: { collection, class: name }, total: group.rows.length, fields: fieldsOf(collection, group) });
    return { ids, nativeIds, classes: new Map(Array.from(classes, ([name, { rows }]) => [name, Uint32Array.from(rows)])) };
  }
  const keys = { buses: rowsOf('buses', buses), devices: rowsOf('devices', devices), signals: rowsOf('signals', signals) };

  const rows = rowsByIdentifier(buses.nativeIds);
  // A bus that is missing or ambiguous is past every row.
  const rowAt = (number: number | undefined) => rows.get(number!) ?? -1;
  const endsAt = ({ rows: { length }, ends }: ClassRows, end: 0 | 1) => Uint32Array.from({ length }, (_, i) => rowAt(ends[i * 2 + end]));
  const joining = [...devices.classes].filter(([, { ports }]) => branch.ports.every(port => ports.has(port)));
  const single = [...devices.classes].filter(([, { ports }]) => ports.has(terminal));
  return {
    bytes, info: info as unknown as FileIndex['info'], keys, observed, coordinates: buses.coordinates,
    ends: new Map(joining.map(([name, group]) => [name, { from: endsAt(group, 0), to: endsAt(group, 1) }])),
    terminals: new Map(single.map(([name, { rows: { length }, terminals }]) => [name, Uint32Array.from({ length }, (_, i) => rowAt(terminals[i]))])),
    offsets: { buses: buses.offsets, devices: devices.offsets, signals: signals.offsets },
    names: { buses: buses.names, devices: devices.names, signals: signals.names },
  };
}
