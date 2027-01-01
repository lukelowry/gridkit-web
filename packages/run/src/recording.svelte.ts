import { measureOf, recordingName, referenced, referenceField, referenceName, type RecordedOutput, type SampledField } from 'case';
import type { ElementRef } from 'formats';
import { Data, load, Patch, type Fields, type Source } from 'latkit';
import { renderSignal } from 'renderer';
import { recordedField, referenceRow, type Basis, type Plan, type Run, type RunTiles, type TileLimits } from 'solver';
import { untrack } from 'svelte';
import { errorMessage } from 'ui';
import { columnOf, groupings, groupsOf, groupTable, type Group, type Grouping, type Quantity, type RecordedColumns } from './quantities.js';

/** The least, greatest and mean of each group of a quantity's series, by a measure. */
export interface Band { readonly quantity: Quantity; readonly by: Grouping; readonly basis: Basis }
/** Where a recording holds a band: a row of `table` for each group, and the fields that hold its values. */
export interface HeldBand {
  readonly table: string;
  readonly groups: readonly Group[];
  readonly fields: { readonly least: string; readonly greatest: string; readonly mean: string };
}

/** An output a view reads, and whether it reads its value at the reference too. */
type Wanted = RecordedOutput & { readonly reference: boolean };
/** The field of the recording that holds `output` of `table`'s rows. */
const nameOf = ({ table, output }: RecordedOutput) => `${table}:${output}`;
function wantedOf(fields: readonly SampledField[]) {
  const wanted = new Map<string, Wanted>();
  for (const { table, field } of fields) {
    const measure = measureOf(field), output = { table, output: recordedField(measure.output) }, name = nameOf(output);
    wanted.set(name, { ...output, reference: referenced(measure.basis) || !!wanted.get(name)?.reference });
  }
  return wanted;
}

/** What the readers of a recording read together, and how far each part of it is. */
interface Held {
  /** Whether anything of it can be drawn. */
  open(): boolean;
  records(output: RecordedOutput): boolean;
  /** The last time the field `name` is recorded through; undefined until it can be drawn. */
  through(name: string): number | undefined;
  /** Whether the values at the reference are held: at the one asked for, or at the one before it while that is read. */
  referred(output: RecordedOutput, now: boolean): boolean;
  /** The time shown. */
  time(): number;
  changed(): void;
  close(reader: Reader): void;
}

/**
 * One view's claim on a recording: what it reads, which stays recorded for as long as it asks, and what of that it can draw. A
 * recording names no view, so another needs no change here.
 */
export class Reader {
  #fields = $state.raw<ReadonlyMap<string, Wanted>>(new Map());
  #band = $state.raw<(HeldBand & { readonly plan: Plan; readonly name: string }) | null>(null);
  #asked = $state(false);
  #shown = false;
  #outputs: readonly RecordedOutput[] = [];
  constructor(private readonly held: Held) {}

  /** Reads these from here on: outputs, each by the measures named, and a band measured from `reference`. */
  want(fields: readonly SampledField[], band: Band | null = null, reference: number | null = null) {
    untrack(() => {
      this.#asked = true;
      this.#fields = wantedOf(fields);
      this.#band = band && bandOf(band, reference);
      this.held.changed();
    });
  }
  /** What it reads that the run records. */
  readonly #recorded = $derived.by(() => [...this.#fields.values()].filter(output => this.held.records(output)));
  readonly #names = $derived([...this.#recorded.map(nameOf), ...this.#band ? [this.#band.name] : []]);
  /** The plans to record for it, and the outputs whose reference it reads. */
  get wanted() { return { outputs: this.#recorded, band: this.#band }; }

  /** The outputs it can draw at the time shown; one asked for late appears once it has caught up with it. */
  readonly outputs = $derived.by((): readonly RecordedOutput[] => {
    const time = this.held.time();
    const next = this.#recorded.filter(output => {
      const through = this.held.through(nameOf(output));
      return through !== undefined && through >= time && (!output.reference || this.held.referred(output, false));
    });
    const same = next.length === this.#outputs.length && next.every((output, i) => nameOf(output) === nameOf(this.#outputs[i]!));
    return same ? this.#outputs : this.#outputs = next.map(({ table, output }) => ({ table, output }));
  });
  /** The band asked for, once it can be drawn. */
  readonly band = $derived.by((): HeldBand | null => this.#band && this.held.through(this.#band.name) !== undefined ? this.#band : null);
  /** Whether it can draw all it asked for. */
  readonly ready = $derived.by(() => this.#asked && this.held.open() && this.#names.every(name => this.held.through(name) !== undefined)
    && this.#recorded.every(output => !output.reference || this.held.referred(output, true)));
  /** The last time it can draw all it asked for. */
  readonly through = $derived(Math.min(Infinity, ...this.#names.map(name => this.held.through(name) ?? Infinity)));

  /** Whether its view is on screen: time waits for the views that are. */
  get shown() { return this.#shown; }
  set shown(shown: boolean) { if (shown !== this.#shown) { this.#shown = shown; untrack(() => this.held.changed()); } }
  close() { this.held.close(this); }
}
/** Where a recording holds a band measured from `reference`, and the plan that records it. */
export function bandOf({ quantity, by, basis }: Band, reference: number | null) {
  const groups = groupsOf(quantity, by), table = groupTable(groups), key = JSON.stringify([quantity.key, basis, basis === 'value' ? null : reference]);
  const fields = { least: 'least' + key, greatest: 'greatest' + key, mean: 'mean' + key };
  return { table, groups, fields, name: `${table}:${fields.mean}`,
    plan: { kind: 'band' as const, table, fields, groups: groups.map(group => group.columns), basis, reference: referenceRow(reference) } };
}

/** What a recording is of. */
interface RecordingOf {
  readonly run: Pick<Run, 'values' | 'record'>;
  readonly quantities: readonly Quantity[];
  /** The outputs the network draws its branches by, where theirs is a table of several classes. */
  readonly branches: readonly RecordedColumns[];
  readonly limits: TileLimits;
  /** Called once, when latkit has loaded: the dataset that goes beside it, if any. */
  loaded(): Data | undefined;
}

/**
 * Everything views draw of a run: one recording of every case table, each output a field of it, beside the groups that bands are of,
 * and each output's value at the reference. All views draw the same recording, so they share what latkit fetched and decoded of it.
 * An output joins when a view first reads it, from the run's first row, and goes on where it stopped if asked for again. Showing any
 * time, value or change asks the solver nothing; a new reference reads one row.
 */
export class Recording {
  /** What views draw: the recording and the reference, once anything of it can be drawn, and what goes beside. */
  sources = $state.raw<readonly Source[]>([]);
  /** Why nothing more can be drawn. */
  error = $state('');
  /** Whether latkit and the recording are being opened. */
  opening = $state(false);
  #reference = $state<number | null>(null);
  #of = $state.raw<RecordingOf>();
  #records: ReadonlyMap<string, RecordedColumns> = new Map();
  #through = $state.raw<ReadonlyMap<string, number>>(new Map());
  #referred = $state.raw<ReadonlyMap<string, { readonly at: number | null; readonly outputs: ReadonlySet<string> }>>(new Map());
  #values: Data | undefined;
  #beside: readonly Data[] | undefined;
  #tiles: RunTiles | undefined;
  #followed = '';
  #life = new AbortController();
  #referring: AbortController | undefined;
  #closed = false;
  readonly #readers = new Set<Reader>();

  constructor(private readonly time: () => number, private readonly advance: () => void) {}

  /** Starts on what a run records. */
  open(of: RecordingOf) {
    this.#of = of;
    this.#records = new Map([...of.quantities.filter(({ output }) => recordedField(output) === output), ...of.branches]
      .map(recorded => [nameOf({ table: recorded.table.name, output: recorded.output }), recorded]));
    void this.#start(of);
  }
  /** Opens it again after `error`. */
  retry() {
    if (this.#closed || !this.#of) return;
    this.#life.abort();
    this.#tiles?.close();
    this.#tiles = undefined;
    this.sources = [];
    this.#followed = '';
    this.#through = new Map();
    void this.#start(this.#of);
  }
  async #start({ run, quantities, limits, loaded }: RecordingOf) {
    const { signal } = this.#life = new AbortController();
    this.error = '';
    this.opening = true;
    try {
      await load({ workers: true, signal: renderSignal(signal) });
      signal.throwIfAborted();
      this.#beside ??= [loaded() ?? []].flat();
      const base = new Patch(recordingName).axis('Time', 's');
      for (const { name, ids, series } of new Set(Array.from(this.#records.values(), ({ table }) => table))) base.replace(name, ids, { series });
      const grouped = new Map(quantities.flatMap(quantity => groupings.map(by => groupsOf(quantity, by))).map(groups => [groupTable(groups), groups]));
      for (const [table, groups] of grouped) base.replace(table, groups.map(({ id }) => id), { series: Float32Array.from(groups, (_, i) => i) });
      const tiles = await run.record(base.toBytes(), { ...limits, name: recordingName, failed: cause => this.#failed(cause, signal),
        reached: (names, through) => {
          if (signal.aborted) return;
          const next = new Map(this.#through);
          for (const name of names) next.set(name, through);
          this.#through = next;
          this.advance();
        } });
      if (signal.aborted) { tiles.close(); return; }
      this.#tiles = tiles;
      this.#values ??= new Data(referenceName);
      this.sources = [tiles.source, this.#values, ...this.#beside];
      this.opening = false;
      this.#install();
      this.advance();
    } catch (cause) { this.#failed(cause, signal); }
  }
  #failed(cause: unknown, signal: AbortSignal) {
    if (signal.aborted) return;
    this.opening = false;
    this.error = errorMessage(cause);
    this.advance();
  }

  reader(): Reader {
    const reader = new Reader({
      open: () => this.sources.length > 0,
      records: output => !!this.#of && this.#records.has(nameOf(output)),
      through: name => this.#through.get(name),
      referred: ({ table, output }, now) => {
        const held = this.#referred.get(table);
        return !!held?.outputs.has(output) && (!now || held.at === this.#reference);
      },
      time: this.time,
      changed: () => { this.#install(); this.advance(); },
      close: reader => { if (this.#readers.delete(reader)) { this.#install(); this.advance(); } },
    });
    this.#readers.add(reader);
    return reader;
  }
  /** The readers whose views are on screen. */
  get shown() { return [...this.#readers].filter(reader => reader.shown); }

  /** The time deviations are measured from, or null for each output's first value. */
  get reference() { return this.#reference; }
  set reference(time: number | null) {
    if (time === this.#reference) return;
    this.#reference = time;
    this.#refer();
    this.advance();
  }

  /** Records what the readers read, and nothing else. */
  #install() {
    if (!this.#tiles) return;
    const plans = new Map<string, Plan>();
    for (const { wanted: { outputs, band } } of this.#readers) {
      for (const output of outputs) plans.set(nameOf(output), { kind: 'value', table: output.table, field: output.output, columns: this.#records.get(nameOf(output))!.columns });
      if (band) plans.set(band.name, band.plan);
    }
    const followed = JSON.stringify([...plans.keys()].sort());
    if (followed !== this.#followed) {
      this.#followed = followed;
      this.#tiles.follow(plans);
    }
    this.#refer();
  }
  /** Reads each table's values at the reference in one row, and writes them together once all are read. */
  #refer() {
    if (!this.#tiles || !this.#of) return;
    const at = this.#reference, wanted = new Map<string, Set<string>>();
    for (const { wanted: { outputs } } of this.#readers) for (const { table, output, reference } of outputs) if (reference)
      (wanted.get(table) ?? wanted.set(table, new Set()).get(table)!).add(output);
    const changed = [...wanted].filter(([table, outputs]) => {
      const held = this.#referred.get(table);
      return held?.at !== at || [...outputs].some(output => !held.outputs.has(output));
    }).map(([table, outputs]) => [table, new Set([...this.#referred.get(table)?.outputs ?? [], ...outputs])] as const);
    this.#referring?.abort();
    if (!changed.length) return;
    const { run } = this.#of, life = this.#life.signal, { signal } = this.#referring = new AbortController(), either = AbortSignal.any([life, signal]);
    void (async () => {
      const values = await Promise.all(changed.map(([table, outputs]) => {
        const each = Array.from(outputs, output => this.#records.get(nameOf({ table, output }))!.columns), rows = each[0]!.length;
        const columns = new Int32Array(rows * each.length);
        each.forEach((own, i) => columns.set(own, i * rows));
        return run.values(columns, referenceRow(at), either);
      }));
      either.throwIfAborted();
      const referred = new Map(this.#referred);
      changed.forEach(([table, outputs], i) => {
        const { ids } = this.#records.get(nameOf({ table, output: [...outputs][0]! }))!.table;
        this.#values!.replace(table, ids, Object.fromEntries(Array.from(outputs, (output, at): [string, Fields[string]] =>
          [referenceField(output), values[i]!.subarray(at * ids.length, (at + 1) * ids.length)])));
        referred.set(table, { at, outputs });
      });
      this.#referred = referred;
      this.advance();
    })().catch(cause => { if (!signal.aborted) this.#failed(cause, life); });
  }

  /** `quantity`'s value for `ref`'s element in a row of the recording, in full precision. */
  async valueAt(quantity: Quantity, ref: ElementRef, row: number, signal: AbortSignal) {
    const column = columnOf(quantity, ref);
    if (column < 0 || !this.#of) return null;
    const [value] = await this.#of.run.values(Int32Array.of(column), { row }, signal);
    return value !== undefined && Number.isFinite(value) ? value : null;
  }

  close() {
    this.#closed = true;
    this.#life.abort();
    this.#referring?.abort();
    this.#tiles?.close();
    this.#values?.destroy();
    for (const data of this.#beside ?? []) data.destroy();
  }
}
