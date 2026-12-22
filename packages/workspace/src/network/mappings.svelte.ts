import { signalChoices } from '../domain/signal-choices.js';
import type { MappingGroup } from '../domain/mappings.js';
import { nodeOf, type Encoding } from './encoding.js';
import { propertyGroups, readsAt, type PropertyRow } from './properties.js';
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

  readonly groups = $derived.by(() => {
    const groups = propertyGroups(this.plan(), this.#options, this.recorded());
    return groups.map(({ mark, name, rows, later }) => ({
      id: mark.id, name,
      rows: rows.map(row => ({
        ...row, source: mark.target,
        choose: (id: string) => this.#choose(row, id),
        // Store an explicit off only to suppress an inherited mapping.
        remove: row.reads.length ? () => this.set(row, { kind: row.inherits.length ? 'off' : 'inherit' }) : null,
        set: (encoding: Encoding) => this.set(row, encoding),
        choices() {
          const fields = new Map(row.signals.map(field => [field.id, field.unit]));
          for (const { output } of row.reads) if (!fields.has(output)) fields.set(output, undefined);
          return signalChoices(fields, ([id]) => id, ([id, unit]) => ({
            id, unit, label: row.signalLabel(id), description: row.descriptions.get(id), later: later(id),
          }));
        },
      })),
    })) satisfies MappingGroup[];
  });

  set(row: Pick<PropertyRow, 'mark' | 'path'>, encoding: Encoding) {
    this.#options = changedOption(this.#options, row.mark, row.path, nodeOf(encoding, numericConstraint(row.path)));
  }

  #choose(row: PropertyRow, id: string) {
    if (row.reads.length === 1 && row.reads[0]!.output === id) return;
    if (row.inherits.includes(id)) this.set(row, { kind: 'inherit' });
    else {
      const signal = row.signals.find(field => field.id === id);
      if (signal) this.set(row, defaultEncoding(row, signal, this.plan().settings.changeColor));
    }
  }

  reset() { this.#options = {}; }

  clearPartition() {
    let next = this.#options;
    for (const [mark, options] of Object.entries(next)) for (const [path, value] of Object.entries(options))
      if (readsAt(path, value).some(read => read.output.startsWith('partition.'))) next = changedOption(next, mark, path, undefined);
    this.#options = next;
  }
}
