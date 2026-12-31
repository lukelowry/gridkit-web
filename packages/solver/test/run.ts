import { blocksOf, type RecordedFields } from 'solver';
import { Columns, type RunContext } from '../src/columns.js';
import { memoryStorage } from '../src/storage.js';

/** What a run records, by name: the angles of buses `angles`, then another variable of each of `others`. */
export interface Names { readonly angles?: readonly string[]; readonly others?: readonly string[] }
export const recorded = ({ angles = [], others = [] }: Names): RecordedFields => [
  ...angles.length ? [{ class: 'Bus', variables: ['Va'], ids: angles }] : [], ...others.length ? [{ class: 'Other', variables: ['x'], ids: others }] : [],
];
/** Columns by name: an angle's bus, another's own name, or `f:` or `df:` and a bus for a frequency or its deviation. A null reads nothing. */
export const columnsOf = (names: Names) => (...wanted: (string | null)[]) => {
  const blocks = blocksOf(recorded(names));
  return Int32Array.from(wanted, name => {
    if (name === null) return -1;
    const [id, kind] = name.split(':').reverse(), variables = kind === 'f' ? ['busFrequency'] : kind ? ['frequencyDeviation'] : ['Va', 'x'];
    const block = blocks.find(({ variable, ids }) => variables.includes(variable) && ids.includes(id!))!;
    return block.first + block.ids.indexOf(id!);
  });
};
interface Options extends Partial<RunContext> { readonly packetBytes?: number; readonly rows?: number; readonly derived?: ConstructorParameters<typeof Columns>[3] }

/** A run of a row at each of `times`, each value as `value` says: `rows` of them recorded, all and ended unless it says how many. */
export async function runOf(names: Names, times: readonly number[], value: (row: number, column: string) => number, options: Options = {}) {
  const { baseHz = 60, events = [], packetBytes, rows, derived = () => memoryStorage().numbers() } = options;
  const run = new Columns(recorded(names), await memoryStorage().numbers(), { baseHz, events }, derived, packetBytes);
  const ids = [...names.angles ?? [], ...names.others ?? []];
  let at = 0;
  const record = (to: number) => {
    if (to > at) run.append(Float64Array.from({ length: (to - at) * (1 + ids.length) }, (_, i) => {
      const row = at + Math.floor(i / (1 + ids.length)), column = i % (1 + ids.length);
      return column ? value(row, ids[column - 1]!) : times[row]!;
    }));
    at = to;
  };
  record(rows ?? times.length);
  if (rows === undefined) run.end();
  return { run, record, columns: columnsOf(names) };
}
export const signal = () => new AbortController().signal;
