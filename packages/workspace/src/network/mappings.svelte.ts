import { equal } from 'formats';
import { type Basis } from 'solver';
import { fieldOf } from '../domain/measure.js';
import { nodeOf, type Encoding } from './encoding.js';
import { propertyGroups, readsAt, type PropertyRow, type ScaledProperty } from './properties.js';
import { numericConstraint } from './numeric.js';
import type { NetworkPlan } from './plan.js';
import { changedOption, type MarkOptions } from './options.js';
import { defaultEncoding } from './scales.js';

/** One set of edits per open case. The requested plan drives editing, even while a previous plan is drawn. */
export class CaseMappings {
  #options = $state.raw<MarkOptions>({});
  get options() { return this.#options; }
  get customized() { return Object.keys(this.#options).length > 0; }

  constructor(private readonly plan: () => NetworkPlan,
    private readonly recorded: () => ReadonlyMap<string, ReadonlySet<string>> | null) {}

  readonly groups = $derived.by(() => propertyGroups(this.plan(), this.#options, this.recorded()));

  set(row: Pick<PropertyRow, 'mark' | 'path'>, encoding: Encoding) {
    this.#options = changedOption(this.#options, row.mark, row.path, nodeOf(encoding, numericConstraint(row.path)));
  }

  /** Choosing a signal twice clears it. Store an explicit off only to suppress an inherited mapping. */
  choose(row: PropertyRow, id: string) {
    if (row.reads.some(read => read.output === id)) this.set(row, { kind: row.inherits.length ? 'off' : 'inherit' });
    else if (row.inherits.includes(id)) this.set(row, { kind: 'inherit' });
    else {
      const signal = row.signals.find(field => field.id === id);
      if (signal) this.set(row, defaultEncoding(row, signal, this.plan().settings.changeColor));
    }
  }

  /** Reset a scale to its signal's defaults, retaining its basis. */
  #defaults(row: ScaledProperty, basis?: Basis, magnitude?: boolean) {
    const { scale } = row;
    const id = basis ? fieldOf({ ...scale.measure, basis }) : scale.encoding.field;
    return defaultEncoding(row, { ...scale.info, id, kind: scale.info?.kind ?? 'number' }, this.plan().settings.changeColor, magnitude);
  }
  atDefault(row: ScaledProperty) { return equal(row.encoding, this.#defaults(row)); }
  measure(row: ScaledProperty, basis: Basis, magnitude?: boolean) { this.set(row, this.#defaults(row, basis, magnitude)); }
  reset(row?: ScaledProperty) {
    if (row) this.set(row, this.#defaults(row));
    else this.#options = {};
  }

  clearPartition() {
    let next = this.#options;
    for (const [mark, options] of Object.entries(next)) for (const [path, value] of Object.entries(options))
      if (readsAt(path, value).some(read => read.output.startsWith('partition.'))) next = changedOption(next, mark, path, undefined);
    this.#options = next;
  }
}
