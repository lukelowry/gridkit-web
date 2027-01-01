import { branchTable, tableOf, targetOfTable } from 'case';
import { recordableOutputs, targetKey, type CaseDocument, type ElementRef } from 'formats';
import { blocksOf, derivedOutput, derivedOutputs, type Block, type RecordedFields } from 'solver';

/** The elements of one case table that a run records, in case order. */
class RecordedTable {
  readonly ids: readonly string[];
  /** Each row's place among the case's buses or devices, which colors its series. */
  readonly series: Float32Array;
  /** The rows of each model class. */
  readonly classes: ReadonlyMap<string, Int32Array>;
  /** The row of each of the case's buses or devices, or -1. */
  readonly rows: Int32Array;
  readonly #collection: ElementRef['collection'];

  /** `recorded` lists indices of the case's buses or devices, in any order. */
  constructor(private document: CaseDocument, readonly name: string, recorded: readonly Int32Array[]) {
    const target = targetOfTable(name), { collection } = target, all = document.ids(collection);
    const rows = new Int32Array(all.length).fill(-1), ids: string[] = [], series: number[] = [];
    for (const indices of recorded) for (const index of indices) rows[index] = 0;
    const classes = document.targets.filter(other => other.collection === collection);
    let place = 0;
    if (target.class) for (const other of classes) {
      if (other.class === name) break;
      place += document.count(other);
    }
    for (const index of document.indices(target)) {
      if (rows[index]! >= 0) {
        rows[index] = ids.length;
        ids.push(all[index]!);
        series.push(place);
      }
      place++;
    }
    this.#collection = collection;
    this.rows = rows;
    this.ids = ids;
    this.series = Float32Array.from(series);
    this.classes = new Map(classes.filter(other => !target.class || other.class === name)
      .map(other => [other.class!, Int32Array.from([...document.indices(other)], index => rows[index]!).filter(row => row >= 0)]));
  }
  /** The row of `ref`'s element, or -1. */
  row(ref: ElementRef) {
    const address = this.document.address(ref.id);
    return ref.collection === this.#collection && address?.collection === ref.collection ? this.rows[address.index]! : -1;
  }
  element(ref: ElementRef) { return this.document.get(ref); }
}

/** One output of the elements of one table, whether a run recorded it or not. */
export interface Recordable {
  /** The same in every run of the case. */
  readonly key: string;
  readonly label: string;
  /** Its case table, Bus or a device class. */
  readonly scope: string;
  readonly output: string;
  readonly unit: string;
}
/** What a run recorded of one output, as a table of its recording holds it. */
export interface RecordedColumns {
  readonly table: Pick<RecordedTable, 'name' | 'ids' | 'series'>;
  readonly output: string;
  /** The run's column for each row of `table`, or -1 where it records none. */
  readonly columns: Int32Array;
}
/** One that a run recorded. */
export interface Quantity extends Recordable, RecordedColumns {
  readonly table: RecordedTable;
  /** How many elements it records. */
  readonly count: number;
}

/** The run's column of `quantity` for `ref`'s element, or -1. */
export function columnOf({ table, columns }: Quantity, ref: ElementRef) {
  const row = table.row(ref);
  return row < 0 ? -1 : columns[row]!;
}
export const isRecorded = (output: Recordable): output is Quantity => 'columns' in output;
/** Whether some element records every one of these, so a plot can draw them together. One not recorded yet is to be, of each element of its class. */
export function overlap(...outputs: readonly Recordable[]) {
  const [first, ...others] = outputs.filter(isRecorded);
  return outputs.every(({ scope }) => scope === outputs[0]!.scope) &&
    (!first || first.columns.some((column, row) => column >= 0 && others.every(({ columns }) => columns[row]! >= 0)));
}

function outputOf(document: CaseDocument, scope: string, output: string): Recordable {
  const known = recordableOutputs(targetOfTable(scope), document.models).find(({ name }) => name === output);
  const { label, unit } = derivedOutput(output) ?? { label: known?.description || output, unit: known?.units ?? '' };
  return { key: JSON.stringify([scope, output, unit]), label, scope, output, unit };
}
/** Everything a run of the case can record, in the order a run lists what it did. */
export function recordableOf(document: CaseDocument): Recordable[] {
  const scopes = new Set(document.targets.filter(({ collection }) => collection !== 'signals').map(target => tableOf(target)!)), buses = scopes.delete('Bus');
  return [...(buses ? ['Bus', ...scopes] : [...scopes]).flatMap(scope => recordableOutputs(targetOfTable(scope), document.models).map(({ name }) => name).sort()
    .map(output => outputOf(document, scope, output))), ...buses ? derivedOutputs.map(({ output }) => outputOf(document, 'Bus', output)) : []];
}

/** What a run records: buses, then devices by class, then what the solver derives. GridKit's ID order can differ from the case's. */
export function quantitiesOf(document: CaseDocument, fields: RecordedFields): Quantity[] {
  const indices = new Map<readonly string[], Int32Array>(), recorded = new Map<string, Int32Array[]>();
  for (const { class: name, ids } of fields) {
    const { collection } = targetOfTable(name);
    const own = Int32Array.from(ids, id => {
      const index = document.nativeIndex(collection, collection === 'buses' ? Number(id) : id);
      if (index === undefined || index < 0) throw new Error(`The recording names ${name} ${id}, which the case does not hold.`);
      return index;
    });
    indices.set(ids, own);
    const others = recorded.get(name);
    if (others) others.push(own); else recorded.set(name, [own]);
  }
  const tables = new Map(Array.from(recorded, ([name, lists]) => [name, new RecordedTable(document, name, lists)]));
  const order = ['Bus', ...document.targets.flatMap(target => target.collection === 'devices' && target.class ? [target.class] : [])];
  const place = ({ class: name, variable }: Block) => derivedOutput(variable) ? order.length : order.indexOf(name);
  return blocksOf(fields).sort((a, b) => place(a) - place(b) || (a.variable < b.variable ? -1 : 1))
    .map(({ class: scope, variable: output, ids, first }) => {
      const table = tables.get(scope)!, columns = new Int32Array(table.ids.length).fill(-1);
      indices.get(ids)!.forEach((index, i) => { columns[table.rows[index]!] = first + i; });
      return { ...outputOf(document, scope, output), table, columns, count: ids.length };
    });
}

/** The outputs recorded of every device that joins two buses, in the one table the network draws them from. One class alone has it already. */
export function branchesOf(document: CaseDocument, quantities: readonly Quantity[]): RecordedColumns[] {
  const name = branchTable(document), own = quantities.filter(({ scope }) => scope !== name && document.ends.has(scope));
  const tables = [...new Set(own.map(({ table }) => table))];
  const table = { name, ids: tables.flatMap(({ ids }) => ids), series: Float32Array.from(tables.flatMap(({ series }) => [...series])) };
  return [...new Set(own.map(({ output }) => output))].map(output => ({ table, output, columns: Int32Array.from(tables.flatMap(each =>
    [...own.find(quantity => quantity.table === each && quantity.output === output)?.columns ?? each.ids.map(() => -1)])) }));
}

/** Recorded output names by collection and model class. */
export function outputsByTarget(quantities: readonly Quantity[]): ReadonlyMap<string, ReadonlySet<string>> {
  const targets = new Map<string, Set<string>>();
  for (const { scope, output, table, columns } of quantities) {
    const { collection } = targetOfTable(scope);
    const add = (key: string) => {
      const names = targets.get(key);
      if (names) names.add(output); else targets.set(key, new Set([output]));
    };
    add(targetKey({ collection }));
    for (const [kind, rows] of table.classes) if (rows.some(row => columns[row]! >= 0)) add(targetKey({ collection, class: kind }));
  }
  return targets;
}

/** How a quantity's series group into bands: all of its scope together, or each class. */
export const groupings = ['all', 'class'] as const;
export type Grouping = typeof groupings[number];
export interface Group { readonly id: string; readonly label: string; readonly columns: Int32Array }
/** `quantity`'s series grouped by `by`. */
export function groupsOf({ scope, table, columns }: Quantity, by: Grouping): Group[] {
  const group = (label: string, columns: Int32Array) => ({ id: JSON.stringify([by, label]), label, columns: columns.filter(column => column >= 0) });
  return by === 'all' ? [group(scope, columns)]
    : Array.from(table.classes, ([kind, rows]) => group(kind, rows.map(row => columns[row]!))).filter(({ columns }) => columns.length);
}
/** The table of a recording that holds these groups. They depend on labels alone, so every quantity grouped alike shares one. */
export const groupTable = (groups: readonly Group[]) => 'groups/' + JSON.stringify(groups.map(({ id }) => id));
