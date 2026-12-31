import { sampledName, type OpenCase, type OpenState, type RunValues, type Views } from 'case';
import { targetKey, type ElementTarget } from 'formats';
import type { Preferences } from 'preferences';
import { untrack } from 'svelte';
import type { TableRows, TableSort } from 'ui';
import { caseColumns, classColumn, nameColumn, ordered, stateColumns, type Column } from './columns.js';
import type { tableFields, TableChoice, TableChoices } from './fields.js';

const unchosen: TableChoice = { order: [], visible: {}, widths: {}, sort: null };

/** The state a run starts from: the one named, and what it holds once read. */
interface StateInput { readonly file: object | null; readonly value: OpenState | null; readonly error: string }
/** What State reads of a run. */
interface RecordedRun {
  readonly busy: boolean;
  readonly recorded: boolean;
  /** What it recorded of each class, by key. */
  readonly outputsByTarget: ReadonlyMap<string, ReadonlySet<string>>;
  /** Those of the elements last asked for, at the time shown. */
  readonly values: RunValues | null;
  readonly clock: { readonly playing: boolean };
}

/**
 * The table of an open case: the columns, sort and rows of the class its views list. Parameters shows what the case gives each
 * element, State what `state` gives it and what `run` recorded of it.
 */
export class Tables {
  /** Whether a table is on screen. */
  shown = $state(false);
  /** What was chosen of State lasts as long as the case: what there is to show changes with its states and runs. */
  #state = $state.raw<TableChoices>({});
  #listed = $state.raw<readonly string[]>([]);

  constructor(private opened: OpenCase, private views: Views, private preferences: Preferences<typeof tableFields>,
    private state: () => StateInput, private run: () => RecordedRun | null | undefined) {}

  readonly #class = $derived.by(() => this.opened.classes.find(({ key }) => key === this.views.tableClass));
  /** The class listed. */
  readonly label = $derived.by(() => this.#class?.display ?? 'All classes');

  get #choices() { return this.views.table === 'state' ? this.#state : this.preferences.value.tables; }
  readonly #choice = $derived.by(() => this.#choices[this.views.tableClass] ?? unchosen);
  #choose(next: Partial<TableChoice>) {
    const tables = { ...this.#choices, [this.views.tableClass]: { ...this.#choice, ...next } };
    if (this.views.table === 'state') this.#state = tables; else this.preferences.set({ tables });
  }

  // While another state is read, or a run has recorded nothing yet, the columns of the last stay in place.
  #lastState: OpenState | null = null;
  readonly #given = $derived.by(() => {
    const { file, value, error } = this.state();
    return value || !file || error ? this.#lastState = value : this.#lastState;
  });
  #lastOutputs: RecordedRun['outputsByTarget'] | undefined;
  readonly #outputs = $derived.by(() => {
    const run = this.run();
    return run?.busy && !run.recorded ? this.#lastOutputs : this.#lastOutputs = run?.outputsByTarget;
  });
  /** The outputs recorded of the class listed. */
  readonly #recorded = $derived.by(() => [...this.#outputs?.get(this.views.tableClass) ?? []]);
  /** Every column its user can show, move or hide, in order. */
  readonly columns = $derived.by((): readonly Column[] => {
    const { document } = this.opened, { table, target } = this.views, { order, visible } = this.#choice;
    const own = !target ? [] : table === 'parameters' ? caseColumns(document, target)
      : stateColumns(document, target, this.#given?.fields(target) ?? [], this.#recorded);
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
  /** What the rows are sorted by: a column on screen, or `id`. */
  readonly #sort = $derived.by((): TableSort | null => {
    const { sort } = this.#choice;
    return sort && (sort.key === 'id' || this.visible.some(({ key }) => key === sort.key)) ? sort : null;
  });
  get sort() { return this.#sort; }
  set sort(sort) { this.#choose({ sort }); }

  #rank: { readonly run: object; readonly by: string; readonly values: RunValues } | null = null;
  /** The values State is sorted by, where a run recorded them: while time moves, those it was sorted by first, so that rows stay in place. */
  readonly #ranked = $derived.by(() => {
    const sort = this.#sort, run = this.run(), { table, tableClass } = this.views;
    if (!sort || !run || table !== 'state' || sampledName(sort.key) === null) this.#rank = null;
    else {
      const by = JSON.stringify([tableClass, sort.key, sort.dir]), { values } = run;
      if (this.#rank?.run !== run || this.#rank.by !== by) this.#rank = null;
      if (values?.whole && targetKey(values.target) === tableClass && !(this.#rank && run.clock.playing)) this.#rank = { run, by, values };
    }
    return this.#rank?.values ?? null;
  });
  readonly rows = $derived.by((): TableRows => {
    const { target, table } = this.views;
    return this.opened.table(table === 'state' ? { target, state: this.#given, values: () => this.run()?.values ?? null, ranked: () => this.#ranked } : { target });
  });

  /** Says which rows are drawn. */
  list = (ids: readonly string[]) => {
    const rows = untrack(() => this.#listed);
    if (rows.length !== ids.length || ids.some((id, at) => id !== rows[at])) this.#listed = ids;
  };
  /** What State needs of a run while it is on screen: the rows drawn, or the whole class to sort by what was recorded. */
  readonly reads = $derived.by((): { readonly target: ElementTarget; readonly ids: readonly string[] | null } | null => {
    const { table, target } = this.views, sort = this.#sort;
    if (!this.shown || table !== 'state' || !target) return null;
    const whole = sort && sampledName(sort.key) !== null && !(this.#ranked && this.run()?.clock.playing);
    return { target, ids: whole ? null : this.#listed };
  });
}
