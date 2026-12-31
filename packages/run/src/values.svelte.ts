import { targetOfTable, type RunValues } from 'case';
import type { ElementTarget } from 'formats';
import type { Run, TimeRange } from 'solver';
import type { Quantity } from './quantities.js';

/** Where a class's outputs lie among the columns read: each element a row of `outputs.length`, negative where it records none. */
interface Layout extends Pick<RunValues, 'target' | 'outputs' | 'rows' | 'whole'> { readonly columns: Int32Array }
function layoutOf(target: ElementTarget, quantities: readonly Quantity[]): Layout | null {
  const table = quantities.find(({ scope, table }) => targetOfTable(scope).collection === target.collection && table.classes.has(target.class!))?.table;
  if (!table) return null;
  const members = table.classes.get(target.class!)!;
  const own = quantities.filter(quantity => quantity.table === table && members.some(row => quantity.columns[row]! >= 0));
  if (!own.length) return null;
  const width = own.length, columns = new Int32Array(members.length * width);
  own.forEach((quantity, i) => members.forEach((row, at) => { columns[at * width + i] = quantity.columns[row]!; }));
  return { target, whole: true, columns, outputs: own.map(({ output }) => output), rows: new Map(Array.from(members, (row, at) => [table.ids[row]!, at])) };
}
/** The rows of `ids` alone. */
function windowOf(layout: Layout, ids: readonly string[] | null): Layout {
  if (!ids) return layout;
  const rows = new Map<string, number>(), width = layout.outputs.length, columns: number[] = [];
  for (const id of ids) {
    const index = layout.rows.get(id);
    if (index === undefined || rows.has(id)) continue;
    rows.set(id, rows.size);
    columns.push(...layout.columns.subarray(index * width, (index + 1) * width));
  }
  return { ...layout, whole: false, rows, columns: Int32Array.from(columns) };
}

/** What reads a run's values: the run, what it records, and the times it has. */
export interface ValueSource {
  readonly run: Pick<Run, 'values'>;
  readonly quantities: readonly Quantity[];
  range(): TimeRange | null;
  failed(cause: unknown): void;
}

/** One class's values at the time shown: one read in flight, always of the time last asked for. */
export class ValuesAt {
  current = $state.raw<RunValues | null>(null);
  #source: ValueSource | undefined;
  #target: ElementTarget | null = null;
  #ids: readonly string[] | null = null;
  #all: Layout | null = null;
  #window: Layout | null = null;
  #shown = false;
  #asked = false;
  #reading = false;
  /** Ends the rest between two reads. */
  #wake = () => {};
  readonly #life = new AbortController();

  constructor(private readonly time: () => number) {}

  /** Starts on what a run records. */
  open(source: ValueSource) { this.#source = source; this.#lay(); }
  /** The elements to read: a class, all of it or the rows on screen. With none, it rests and keeps what it last read. */
  show(target: ElementTarget | null, ids: readonly string[] | null) {
    const shown = this.#shown, same = this.#target === target;
    this.#shown = !!target;
    if (!target || shown && same && this.#ids === ids) return;
    this.#target = target; this.#ids = ids;
    if (!same) { this.#lay(); return; }
    this.#window = this.#all && windowOf(this.#all, ids);
    this.#now();
  }
  /** Reads what is newly on screen without waiting for the next time. */
  #now() { this.moved(); this.#wake(); }
  #lay() {
    this.#all = this.#target && this.#source ? layoutOf(this.#target, this.#source.quantities) : null;
    this.#window = this.#all && windowOf(this.#all, this.#ids);
    this.current = null;
    this.#now();
  }

  /** The time shown, or what is recorded there, changed. */
  moved() {
    if (!this.#shown || !this.#window || this.#life.signal.aborted) return;
    this.#asked = true;
    if (!this.#reading) void this.#read();
  }
  async #read() {
    this.#reading = true;
    try {
      while (this.#asked && this.#window && this.#source) {
        this.#asked = false;
        const view = this.#window, all = this.#all, source = this.#source, at = this.time(), started = performance.now(), range = source.range();
        const { target, outputs, rows, whole, columns } = view;
        try {
          const values = !columns.length || range && (at < range[0] || at > range[1]) ? new Float64Array(columns.length).fill(NaN)
            : await source.run.values(columns, { at }, this.#life.signal);
          // Rows scrolled to since are read next. What was read of these holds.
          if (all === this.#all) this.current = { target, outputs, rows, whole, at, values };
        } catch (cause) {
          if (all !== this.#all) continue;
          this.#window = this.#all = null;
          this.current = null;
          source.failed(cause);
        }
        await new Promise<void>(resolve => { this.#wake = resolve; setTimeout(resolve, Math.max(0, started + 250 - performance.now())); });
      }
    } finally { this.#reading = false; }
  }
  close() { this.#life.abort(); this.#window = this.#all = null; }
}
