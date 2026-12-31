import { sampledName, type OpenCase, type OpenState, type RunValues, type Views } from 'case';
import { targetKey, type ElementTarget } from 'formats';
import type { Preferences } from 'preferences';
import { untrack } from 'svelte';
import type { TableSort, TableSource } from 'ui';
import { caseColumns, classColumn, nameColumn, ordered, stateColumns, type Column } from './columns.js';
import type { tableFields, TableChoice, TableChoices } from './fields.js';

const unchosen: TableChoice = { order: [], visible: {}, widths: {}, sort: null };

/**
 * The table of an open case: the columns, sort and rows of the class its views list. Parameters shows what the case gives each
 * element, State what `state` gives it and what a run recorded of it, `values`.
 */
export class Tables {
  /** Whether a table is on screen. */
  shown = $state(false);
  /** What was chosen of State lasts as long as the case: what there is to show changes with its states and runs. */
  #state = $state.raw<TableChoices>({});
  #rows = $state.raw<readonly string[]>([]);
  #framed: RunValues | null = null;

  constructor(private opened: OpenCase, private views: Views, private preferences: Preferences<typeof tableFields>,
    private state: () => OpenState | null, private values: () => RunValues | null) {}

  readonly #class = $derived.by(() => this.opened.classes.find(({ key }) => key === this.views.tableClass));
  /** The class listed. */
  readonly label = $derived.by(() => this.#class?.display ?? 'All classes');

  get #choices() { return this.views.table === 'state' ? this.#state : this.preferences.value.tables; }
  readonly #choice = $derived.by(() => this.#choices[this.views.tableClass] ?? unchosen);
  #choose(next: Partial<TableChoice>) {
    const tables = { ...this.#choices, [this.views.tableClass]: { ...this.#choice, ...next } };
    if (this.views.table === 'state') this.#state = tables; else this.preferences.set({ tables });
  }

  /** The outputs recorded of the class listed. They stay the same from one time to the next. */
  readonly #recorded = $derived.by(() => {
    const values = this.values();
    return values && targetKey(values.target) === this.views.tableClass ? values.outputs : undefined;
  });
  /** Every column its user can show, move or hide, in order. */
  readonly columns = $derived.by((): readonly Column[] => {
    const { document } = this.opened, { table, target } = this.views, { order, visible } = this.#choice;
    const own = !target ? [] : table === 'parameters' ? caseColumns(document, target)
      : stateColumns(document, target, this.state()?.fields(target) ?? [], this.#recorded ?? []);
    return ordered(!target || this.#class?.named ? [nameColumn, ...own] : own, order, ({ key }) => key)
      .map(column => ({ ...column, visible: visible[column.key] ?? column.visible }));
  });
  /** The columns on screen. A table of every class starts with the class. */
  readonly visible = $derived.by((): readonly Column[] =>
    [...this.views.target ? [] : [classColumn], ...this.columns.filter(({ visible }) => visible)]);

  toggle = (key: string) => {
    const column = this.columns.find(column => column.key === key);
    if (column) this.#choose({ visible: { ...this.#choice.visible, [key]: !column.visible } });
  };
  /** Moves a column beside another. */
  move = (key: string, target: string, after: boolean) => {
    const order = this.columns.map(({ key }) => key).filter(other => other !== key), at = order.indexOf(target);
    if (at >= 0) this.#choose({ order: order.toSpliced(at + Number(after), 0, key) });
  };
  /** Puts back the columns, their order and widths. The sort stays. */
  reset = () => { this.#choose({ order: [], visible: {}, widths: {} }); };

  get widths() { return this.#choice.widths; }
  set widths(widths) { this.#choose({ widths }); }

  // Read a part at a time, so a column resized neither sorts the rows again nor reads them.
  /** Where the column sorted by is, null for the element's own number or ID; undefined while it is not on screen. */
  readonly #sorted = $derived.by(() => {
    const key = this.#choice.sort?.key, at = this.visible.findIndex(column => column.key === key);
    return key === 'id' ? null : at < 0 ? undefined : at;
  });
  readonly #direction = $derived.by(() => this.#choice.sort?.dir);
  readonly #sort = $derived.by((): TableSort | null =>
    this.#sorted === undefined || !this.#direction ? null : { column: this.#sorted, dir: this.#direction });
  get sort() { return this.#sort; }
  set sort(next) {
    this.#choose({ sort: next && { key: next.column === null ? 'id' : this.visible[next.column]!.key, dir: next.dir } });
  }

  readonly #keys = $derived.by(() => JSON.stringify(this.visible.map(({ key }) => key)));
  /** The rows. A window read in an effect is read again, where it is, as what the run shows changes. */
  readonly source = $derived.by((): TableSource => {
    const { target, table } = this.views, state = table === 'state';
    const { window, locate } = this.opened.table({ target, keys: JSON.parse(this.#keys) as string[], state: state ? this.state() : null });
    return !state ? { window, locate: locate! } : {
      window: (...asked) => { this.#frame(); return window(...asked); },
      locate: (...asked) => { untrack(() => this.#frame()); return locate!(...asked); },
    };
  });
  #frame() {
    const values = this.values();
    if (values !== this.#framed) this.opened.frame(this.#framed = values);
  }

  /** Says which rows are on screen. */
  list = (ids: readonly string[]) => {
    const rows = untrack(() => this.#rows);
    if (rows.length !== ids.length || ids.some((id, at) => id !== rows[at])) this.#rows = ids;
  };
  /** What State needs of a run while it is on screen: the rows there, or the whole class to sort it by what was recorded. */
  readonly reads = $derived.by((): { readonly target: ElementTarget; readonly ids: readonly string[] | null } | null => {
    const { table, target } = this.views, sorted = this.#sorted;
    if (!this.shown || table !== 'state' || !target) return null;
    return { target, ids: sorted != null && sampledName(this.visible[sorted]!.key) !== null ? null : this.#rows };
  });
}
