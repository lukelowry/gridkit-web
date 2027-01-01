import { dataset, tableOf, type OpenCase, type OpenState } from 'case';
import type { Partition } from 'formats';
import { Data } from 'latkit';
import { Pace } from 'renderer';
import type { Columns, Drawing } from './drawing.js';
import { tableOfMark, targetsOf, type Mark } from './marks.js';
import { partitionColumns } from './partition.js';

/** A case's columns as latkit draws them, with those of the state and the partition open with it, each written once a drawing reads it. */
export class NetworkData {
  readonly #case = new Data(dataset);
  readonly #state = new Data('state');
  readonly #partition = new Data('partition');
  readonly sources = [this.#case, this.#state, this.#partition] as const;
  /** The fields held of each mark's elements, of the case and of the state read. */
  readonly #cased = new Map<Mark, Set<string>>();
  readonly #stated = new Map<Mark, Set<string>>();
  #read: OpenState | null = null;
  #member: { readonly of: Partition; readonly names: ReadonlySet<string> } | null = null;
  constructor(private readonly opened: OpenCase) {}

  /** Writes what `drawing` reads and is not there yet. */
  async install({ reads }: Drawing, signal: AbortSignal) {
    const { of: partition, names } = reads.partition;
    if (partition && names.size && (this.#member?.of !== partition || [...names].some(name => !this.#member!.names.has(name)))) {
      this.#partition.replace('Bus', partition.ids, partitionColumns(partition, names));
      this.#member = { of: partition, names };
    }
    await this.#write(this.#case, this.#cased, reads.case, null, signal);
    const { of: state, columns } = reads.state;
    if (!state || !columns.size) return;
    if (state !== this.#read) { this.#stated.clear(); this.#read = state; }
    await this.#write(this.#state, this.#stated, columns, state, signal);
  }
  async #write(data: Data, written: Map<Mark, Set<string>>, columns: Columns, state: OpenState | null, signal: AbortSignal) {
    const pace = new Pace(), { document } = this.opened;
    for (const [mark, names] of columns) {
      const held = written.get(mark), fields = [...names].filter(name => !held?.has(name)), table = tableOfMark(document, mark);
      if (!fields.length) continue;
      let started = !!held;
      for (const target of targetsOf(document, mark)) {
        const count = document.count(target);
        let offset = 0, read: number;
        do {
          // The worker reads the next rows while the page yields.
          const [{ ids, fields: values }] = await Promise.all([this.opened.columns(tableOf(target)!, fields, offset, signal, state), pace.ready(signal)]);
          signal.throwIfAborted();
          pace.spend(() => { if (started) data.set(table, ids, values); else data.replace(table, ids, values); });
          started = true;
          offset += read = ids.length;
        } while (read && offset < count);
      }
      written.set(mark, new Set([...held ?? [], ...fields]));
    }
  }
  destroy() { for (const data of this.sources) data.destroy(); }
}
