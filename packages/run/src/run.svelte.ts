import { outputMeasure, tableOf, type RunValues } from 'case';
import type { CaseDocument, ElementTarget, IdaDiagnostics, Models, SolverFile, StudyEvent } from 'formats';
import {
  failureOf, isTerminal, referenceRow, type Extent, type ExtentQuery, type Files, type Run, type RunUpdate, type Solver, type TileLimits, type TimeRange,
} from 'solver';
import { errorMessage } from 'ui';
import { Clock } from './clock.svelte.js';
import { outputsByTarget, quantitiesOf, type Quantity } from './quantities.js';
import { Recording } from './recording.svelte.js';
import { switching } from './switching.js';
import { ValuesAt } from './values.svelte.js';

/** What to run. */
export interface RunRequest {
  readonly document: CaseDocument;
  /** What its files are named for. */
  readonly name: string;
  readonly events: readonly StudyEvent[];
  readonly duration: number | undefined;
  /** The devices its starting state takes out of service. */
  readonly offline: readonly string[];
  /** The solver file and the files it names, for a solver of these models. */
  prepare(models: Models): Promise<{ readonly solver: SolverFile; readonly files: Files }>;
}
export interface Download { readonly name: 'results' | 'log' | 'ida'; readonly file: string; blob(): Promise<Blob> }
/** What a run recorded of a signal: over the whole of it so far, or at the time shown. */
interface SampledExtent { readonly field: string; readonly magnitude: boolean; readonly domain: 'all' | 'shown' }

/** A run: how far it is, what it records, and the time of it that is shown. */
export class RunSession {
  status = $state.raw<RunUpdate>({ state: 'preparing', rows: 0, range: null, fields: null, timing: null, ida: false });
  readonly busy = $derived(!isTerminal(this.status.state));
  /** The solver file it was given, once its solver took it. */
  submitted = $state.raw<SolverFile>();
  /** What it records, once it has recorded a row. */
  quantities = $state.raw<readonly Quantity[]>([]);
  readonly outputsByTarget = $derived(outputsByTarget(this.quantities));
  readonly recorded = $derived(this.quantities.length > 0);
  #readError = $state('');
  #run: Run | undefined;
  readonly #ended = new AbortController();
  /** The times events happen at, by name. */
  readonly events: readonly { readonly time: number; readonly label: string }[];
  readonly clock = new Clock(() => this.busy, () => this.#values.moved());
  readonly #values = new ValuesAt(() => this.clock.time);
  readonly recording = new Recording(() => this.clock.time, () => this.#advance());
  /** What the network reads of it. */
  readonly network = this.recording.reader();
  readonly #duration: number | undefined;

  constructor(solver: () => Promise<Solver>, readonly request: RunRequest, private readonly limits: TileLimits) {
    this.events = request.events.flatMap(({ label, time }) => label && time !== undefined ? [{ time, label }] : []);
    this.#duration = request.duration;
    void this.#start(solver).catch(cause => this.#hear({ ...this.status, state: 'failed', error: failureOf(cause) }));
  }
  async #start(solver: () => Promise<Solver>) {
    const { document, events, prepare } = this.request, { signal } = this.#ended;
    const chosen = await solver();
    if (signal.aborted) return;
    const { solver: file, files } = await prepare(chosen.models);
    if (signal.aborted) return;
    this.submitted = file;
    this.#run = chosen.start({ solver: file, files, baseHz: document.details.baseHz, events: events.flatMap(({ time }) => time === undefined ? [] : [time]) }, update => this.#hear(update));
  }
  #hear(update: RunUpdate) {
    if (this.#ended.signal.aborted) return;
    const { rows, range } = this.status, { time } = this.clock;
    this.status = update;
    if (!rows && update.rows) this.#record();
    // A row recorded past the time shown, or a second at that time, changes what is there.
    else if (rows < update.rows && (range?.[1] ?? -Infinity) <= time && (update.range?.[1] ?? -Infinity) >= time) this.#values.moved();
    this.#advance();
  }
  #record() {
    const { document, events, offline } = this.request, run = this.#run!, { fields } = this.status;
    try { this.quantities = quantitiesOf(document, fields!); }
    catch (cause) { this.#readError = errorMessage(cause); return; }
    const { quantities, limits } = this;
    this.#values.open({ run, quantities, range: () => this.status.range, failed: cause => { this.#readError = errorMessage(cause); } });
    this.recording.open({ run, quantities, limits, loaded: () => {
      this.clock.start();
      return switching(document, events, offline);
    } });
  }

  readonly failed = $derived(this.status.state === 'failed');
  readonly stopped = $derived(this.status.state === 'cancelled');
  /** Why it failed, or why some of it cannot be shown. */
  readonly error = $derived(this.status.error?.message || this.recording.error || this.#readError);
  /** The times it was asked to run for, or those it has recorded. */
  readonly timeline = $derived.by((): TimeRange => {
    const { range } = this.clock;
    return this.#duration !== undefined ? [0, this.#duration] : [range[0], Math.max(range[1], this.status.range?.[1] ?? 0)];
  });
  /** Moves the end of time to what every view on screen can draw, or to what is recorded where there is none or something failed. */
  #advance() {
    const { range } = this.status, { shown } = this.recording;
    if (!range || this.#closed || !this.error && (!this.recorded || shown.some(reader => !reader.ready))) return;
    const through = Math.min(Infinity, ...shown.map(reader => reader.through));
    this.clock.extend([range[0], Math.max(Number.isFinite(through) ? through : range[1], this.clock.range[1])]);
  }

  /** One class's values at the time shown, in full precision. */
  get values(): RunValues | null { return this.#values.current; }
  /** Reads those of a class, all of it or the rows on screen, until told otherwise. */
  show(target: ElementTarget | null, ids: readonly string[] | null = null) { this.#values.show(target, ids); }

  /** What reads the bounds of a signal of `of` over a window of the run; null where nothing is recorded of it. */
  #extents(of: ElementTarget | Quantity, { field, magnitude }: SampledExtent) {
    const run = this.#run, { output, basis } = outputMeasure(field);
    const quantity = 'columns' in of ? of : this.quantities.find(q => q.output === output && q.scope === tableOf(of));
    if (!run || !quantity) return null;
    const { columns } = quantity, reference = referenceRow(basis === 'value' ? null : this.recording.reference);
    return (window: ExtentQuery['window'], signal: AbortSignal) => run.extent({ columns, basis, reference, magnitude, window }, signal);
  }
  async extent(of: ElementTarget | Quantity, signal: SampledExtent, abort: AbortSignal): Promise<Extent | null> {
    const read = this.#extents(of, signal), { rows } = this.status;
    return read && rows ? read(signal.domain === 'all' ? { from: 0, count: rows } : { at: this.clock.time }, abort) : null;
  }
  /** Says a signal's extent in an effect, as the run records and time moves. A row is read once, and seeks while one is read join. */
  watch(of: ElementTarget | Quantity, signal: SampledExtent, abort: AbortSignal, update: (extent: Extent | null) => void, failed: (cause: unknown) => void) {
    const whole = signal.domain === 'all', extent = this.#extents(of, signal);
    if (!extent) return;
    let next = 0, rows = 0, at = 0, reading = false, dirty = false, bounds: Extent | null = null;
    const read = async () => {
      reading = true;
      try {
        while (dirty && !abort.aborted) {
          dirty = false;
          const end = rows;
          if (whole && end <= next) break;
          const range = await extent(whole ? { from: next, count: end - next } : { at }, abort);
          if (abort.aborted) return;
          next = end;
          if (!whole || !bounds) bounds = range;
          else if (range) bounds = [Math.min(bounds[0], range[0]), Math.max(bounds[1], range[1])];
          update(bounds);
        }
      } catch (cause) { if (!abort.aborted) failed(cause); }
      finally { reading = false; }
    };
    $effect(() => {
      ({ rows } = this.status);
      if (!whole) at = this.clock.time;
      dirty = true;
      if (rows && !reading) void read();
    });
  }

  #diagnostics: Promise<IdaDiagnostics> | undefined;
  /** IDA's diagnostics, read once; null where it wrote none. */
  diagnostics() { return this.status.ida && this.#run ? this.#diagnostics ??= this.#run.diagnostics() : null; }

  /** What it made, once it has ended. */
  readonly downloads = $derived.by((): readonly Download[] => {
    const run = this.#run, { name } = this.request;
    if (this.busy || !run) return [];
    return [...this.recorded ? [{ name: 'results' as const, file: `${name}.results.csv`, blob: () => run.csv() }] : [],
      { name: 'log' as const, file: `${name}.run.log`, blob: () => run.log() },
      ...this.status.ida ? [{ name: 'ida' as const, file: `${name}.ida.json`, blob: () => run.ida() }] : []];
  });

  /** Stops it where it is. What it recorded stays. */
  async stop() {
    if (!this.busy) return;
    if (!this.#run) {
      this.#ended.abort();
      this.status = { ...this.status, state: 'cancelled' };
      return;
    }
    try { await this.#run.stop(); } catch (cause) { this.#readError = errorMessage(cause); }
  }
  #closed = false;
  /** Ends it and removes what it kept, once the views it moved draw from `next`'s run. */
  close(next?: Clock) {
    if (this.#closed) return;
    this.#closed = true;
    this.#ended.abort();
    this.#values.close();
    if (this.busy) this.status = { ...this.status, state: 'cancelled' };
    const release = () => { this.recording.close(); void this.#run?.close(); };
    if (next) next.afterSwap(this.clock, release); else release();
    this.clock.close();
  }
}
