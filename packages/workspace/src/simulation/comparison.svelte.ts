import { SvelteMap } from 'svelte/reactivity';
import { outputIds, studyFormat, targetKey, type Channel, type ElementTarget, type FieldInfo } from 'formats';
import { errorMessage } from '../errors.js';
import type { Grouping, PlotData } from '../plot/plot.js';
import type { PlotFeed } from '../plot/plot-feed.svelte.js';
import { sameTime } from '../results/time.js';
import { Feed } from '../results/client.js';
import { projectionColumn, type ComparisonPlan, type Statistics, type Tolerance } from '../results/compare.js';
import type { RunFeed } from '../results/feed.svelte.js';
import type { TableReader } from '../results/values.svelte.js';
import { comparisonLabel, errorMeasures, pinnedField, signalLabel, type ErrorMeasure, type Origin } from '../domain/signals.js';
import { byElement, channelLabel, matches, quantitiesOf, quantityKey, type Quantity } from './channels.js';
import type { Execution } from './execution.svelte.js';
import type { RunSession } from './run.svelte.js';

type Mode = 'values' | 'error' | 'validation';
type ErrorOrigin = Extract<Origin, { kind: 'error' }>;
const defaults: Tolerance = { absolute: 1e-5, relative: 1e-3 };
const projections = Object.keys(errorMeasures) as ErrorMeasure[];
const sameTolerance = (a: Tolerance, b: Tolerance) => a.absolute === b.absolute && a.relative === b.relative;
const unitOf = (unit: string, measure: ErrorMeasure) => measure === 'relative' ? '%' : unit;

/** One aligned reader. Its table, map and subplot all use the same case rows. */
class Comparison {
  readonly channels: readonly Channel[];
  readonly total: number;
  #task = new Feed();
  #recount = new Feed();
  feed = $state.raw<RunFeed>();
  plot = $state.raw<PlotFeed>();
  table: TableReader | undefined;
  stats = $state.raw<Statistics>();
  error = $state('');
  done = $state(false);
  #settled = false;
  #projections = new Map<ErrorMeasure, Quantity>();
  #fail = (cause: unknown) => { this.error = errorMessage(cause); };

  constructor(private run: RunSession, readonly candidate: Execution, readonly reference: Execution, readonly key: string,
    readonly data: string, readonly quantity: Quantity, other: Quantity, anchor: string | null, public tolerance: Tolerance,
    readonly retained: boolean) {
    const peers = byElement(other);
    const common = this.channels = quantity.channels.filter(c => matches(c, peers));
    this.total = quantity.channels.length + other.channels.length - common.length;
    const origin = anchor === null ? null : common.findIndex(c => c.element.id === anchor);
    if (!common.length || origin === -1) { this.error = 'No matching channels or reference bus.'; return; }
    const plan: ComparisonPlan = {
      candidate: common.map(c => c.column), reference: common.map(c => peers.get(c.element.id)!.column),
      interval: studyFormat.interval(run.study) ?? null,
      events: run.context.events, angle: quantity.output === outputIds.angle, anchor: origin,
    };
    const worker = candidate.results!;
    this.#task.start(async signal => {
      await worker.compare(reference.results!, plan, tolerance, retained ? data : null, signal, async stats => {
        const previous = this.stats;
        this.stats = stats;
        if (retained && !this.feed) {
          const results = worker.source(data);
          const { feed, plot } = await run.tiles.open(candidate, data, results, this.#fail);
          if (signal.aborted) { await feed.close(); return; }
          this.table = { results, range: () => this.range, failed: this.#fail };
          this.feed = feed;
          this.plot = plot;
          feed.start([], [{ ...quantity, channels: common }], run.trace.reference);
          run.bindSources();
        } else if (this.table && previous && previous.through <= run.playhead.time && stats.through >= run.playhead.time) run.table.moved(this.table);
      });
      this.#settled = true;
      if (sameTolerance(tolerance, this.tolerance)) this.done = true;
      else this.#count();
    }, this.#fail);
  }

  project(measure: ErrorMeasure) {
    let q = this.#projections.get(measure);
    if (!q) {
      const { absolute, relative } = this.tolerance;
      const output = measure + ':' + this.quantity.output + (measure === 'margin' ? ':' + absolute + ':' + relative : '');
      q = quantitiesOf(this.channels.map((c, i) => ({ ...c, output, unit: unitOf(c.unit, measure),
        description: errorMeasures[measure].label + ' in ' + c.output, column: projectionColumn(i, measure, this.tolerance) })))[0]!;
      this.#projections.set(measure, q);
      this.feed!.add(q.channels);
    }
    return q;
  }

  retest(tolerance: Tolerance) {
    if (sameTolerance(this.tolerance, tolerance)) return;
    this.tolerance = tolerance;
    this.#projections.delete('margin');
    this.done = false;
    if (this.#settled) this.#count();
  }
  #count() {
    this.#recount.start(async signal => {
      if (this.stats) {
        const violations = await this.candidate.results!.violations(this.data, this.tolerance, signal);
        signal.throwIfAborted();
        this.stats = { ...this.stats, violations };
      }
      this.done = true;
    }, this.#fail);
  }
  readonly covered = $derived.by(() => this.run.covers(this));
  get range() { return this.stats && [this.stats.first, this.stats.through] as const; }
  get worst() { return this.stats && this.channels[this.stats.worst]; }
  get duration() {
    const [start, end] = this.run.timeline;
    return end - start;
  }
  get incomplete() {
    const { stats, candidate, reference } = this;
    if (candidate.status.state === 'cancelled' || reference.status.state === 'cancelled') return 'Run cancelled.';
    if (!stats?.samples) return 'No comparable samples.';
    if (this.channels.length !== this.total) return 'Some elements are unmatched.';
    const [start, end] = this.run.timeline;
    if (stats.first > start && !sameTime(stats.first, start)) return 'Recording starts late.';
    if (stats.through < end && !sameTime(stats.through, end)) return 'Recording ends early.';
    if (stats.missing) return 'Missing signal values.';
    switch (stats.issue) {
      case 'gap': return 'Missing recording intervals.';
      case 'insufficient': return 'Too few samples to compare a continuous interval.';
      case 'discontinuity': return 'Unresolved angle discontinuity.';
    }
  }
  get verdict() {
    const { stats, candidate, reference } = this;
    if (this.error || candidate.error || reference.error) return 'Failed';
    if (candidate.busy || reference.busy || !this.done) return 'Pending';
    if (stats?.violations) return 'Fail';
    return this.incomplete ? 'Incomplete' : 'Pass';
  }
  freeze() { this.#task.stop(); this.#recount.stop(); }
  async close() {
    this.freeze();
    try { await this.feed?.close(); }
    finally { if (this.retained) await this.candidate.results?.release(this.data); }
  }
}

/** Count a quantity's coverage once for all class menus. Keep no per-element pair arrays. */
function coverage(quantity: Quantity, other?: Quantity) {
  const counts = new Map<string | undefined, number>();
  const peers = other && byElement(other);
  let total = 0;
  for (const channel of quantity.channels) {
    if (peers && !matches(channel, peers)) continue;
    total++;
    if (channel.class) counts.set(channel.class, (counts.get(channel.class) ?? 0) + 1);
  }
  counts.set(undefined, total);
  return counts;
}

/** Only descriptors are built for the picker. No reader opens until a view selects the field. */
export function signalFields(executions: readonly Execution[], anchor: string | null) {
  const sources = executions.filter(e => e.quantities.length).map(e => ({
    solver: e.solver, quantities: new Map(e.quantities.map(q => [q.key, q])),
  }));
  const counts = new Map<Quantity, Map<Quantity | undefined, ReturnType<typeof coverage>>>();
  const count = (q: Quantity, target: ElementTarget, peer?: Quantity) => {
    let entries = counts.get(q);
    if (!entries) counts.set(q, entries = new Map());
    let classes = entries.get(peer);
    if (!classes) entries.set(peer, classes = coverage(q, peer));
    return classes.get(target.class) ?? 0;
  };
  const cache = new Map<string, FieldInfo[]>();
  return (target: ElementTarget) => {
    const key = targetKey(target);
    const cached = cache.get(key);
    if (cached) return cached;
    const fields: FieldInfo[] = [];
    cache.set(key, fields);
    if (sources.length < 2) return fields;
    for (const a of sources) for (const q of a.quantities.values()) {
      if (q.channels[0]?.element.collection !== target.collection) continue;
      const total = count(q, target);
      if (!total) continue;
      const { output, unit } = q;
      const input = { solver: a.solver.address, collection: target.collection, output, unit };
      const add = (origin: Origin, label: string, present: number) => fields.push({
        id: pinnedField(origin), label, kind: 'number', presence: { present, total },
        unit: origin.kind === 'solver' ? unit : unitOf(unit, origin.measure),
      });
      const field = signalLabel(output, unit);
      add({ kind: 'solver', ...input }, a.solver.name + ' ' + field, total);
      // Pin each pair once, using the earlier selection as its reference regardless of arrival order.
      for (const b of sources) {
        if (a === b) break;
        const other = b.quantities.get(q.key);
        if (!other) continue;
        const matched = count(q, target, other);
        if (!matched) continue;
        const bus = output === outputIds.angle && target.collection === 'buses' && anchor
          ? byElement(q).get(anchor) : undefined;
        const pair = comparisonLabel(a.solver.name, b.solver.name) + ', ' + field;
        for (const measure of projections) {
          const origin = { ...input, kind: 'error' as const, reference: b.solver.address, measure };
          const label = errorMeasures[measure].label + ' (' + pair + ')';
          add({ ...origin, anchor: null }, label, matched);
          if (bus && matches(bus, byElement(other))) add({ ...origin, anchor: bus.element.id }, label + ' from Bus ' + bus.label, matched);
        }
      }
    }
    return fields;
  };
}

export class Comparisons {
  mode = $state<Mode>('values');
  measure = $state<ErrorMeasure>('signed');
  anchor = $state<string | null>(null);
  #tolerances = new SvelteMap<string, Tolerance>();
  rows = $state.raw<readonly Comparison[]>([]);
  active = $state.raw<readonly Comparison[]>([]);
  #id = 0;
  #pinned = new Map<Origin, Comparison>();
  constructor(private run: RunSession) {}
  get quantity() { return this.run.trace.axes.x ? null : this.run.trace.axes.y; }
  get tolerance() { return this.quantity && this.#tolerances.get(this.quantity.key) || defaults; }
  get angles() { return this.quantity?.output === outputIds.angle && this.quantity.channels[0]?.element.collection === 'buses'; }
  get peers() { return this.run.executions.filter(e => e !== this.run.reference); }
  /** The display and the downloaded report share one verdict, also for solvers without any comparable rows. */
  readonly results = $derived(this.peers.map(candidate => {
    const row = this.rows.find(r => r.candidate === candidate), reference = this.run.reference;
    const error = candidate.error || reference.error || row?.error || undefined;
    const verdict = row?.verdict ?? (error ? 'Failed' : candidate.busy || reference.busy ? 'Pending' : 'Unavailable');
    const incomplete = verdict === 'Incomplete' || verdict === 'Fail' ? row?.incomplete : undefined;
    return { candidate, row, verdict, error, incomplete };
  }));
  readonly plot = $derived.by((): PlotData | undefined => {
    const subplots = this.rows.flatMap(row => {
      const subplot = row.plot?.plot;
      return subplot && subplot.y === row.project(this.measure) ? [subplot] : [];
    });
    const first = subplots[0];
    if (first) return { subplots, baseHz: this.run.context.baseHz, timeline: this.run.timeline,
      x: null, y: first.y, color: null, basis: first.basis, reference: first.reference, canFillToZero: first.canFillToZero,
      camera: { ...this.run.plotOpening, y: null } };
  });

  restore(previous: Comparisons) {
    this.measure = previous.measure;
    this.anchor = previous.anchor;
    this.#tolerances = new SvelteMap(previous.#tolerances);
    this.mode = previous.mode;
  }

  configure(options: { mode?: Mode; reference?: Execution; measure?: ErrorMeasure; anchor?: string | null; tolerance?: Tolerance }) {
    if (this.run.closed) return;
    if (options.reference) this.run.setReference(options.reference);
    if (options.mode) this.mode = options.mode;
    if (options.measure) this.measure = options.measure;
    if (options.anchor !== undefined) this.anchor = options.anchor;
    if (options.tolerance && this.quantity) this.#tolerances.set(this.quantity.key, options.tolerance);
    this.run.bindSources();
    this.run.advance();
  }

  /** Resolve exactly the demanded pairs. A report can reuse a mapped reader even with a different grouping. */
  refresh(pinned: readonly Origin[], by: Grouping | undefined) {
    const { run, quantity } = this;
    if (!quantity && run.recorded) this.mode = 'values';
    const next = new Map<string, Comparison>();
    const need = (candidate: Execution, reference: Execution, id: string, anchor: string | null, retain: boolean) => {
      const a = candidate.quantities.find(q => q.key === id), b = reference.quantities.find(q => q.key === id);
      if (!a || !b || !candidate.results || !reference.results) return;
      const key = JSON.stringify([candidate.data, reference.data, id, anchor]);
      const existing = next.get(key);
      if (existing) return existing;
      const tolerance = this.#tolerances.get(id) ?? defaults;
      const previous = this.active.find(p => p.key === key);
      const pair = previous && (previous.retained || (!retain && sameTolerance(previous.tolerance, tolerance))) ? previous :
        new Comparison(run, candidate, reference, key, 'comparison-' + this.#id++, a, b, anchor, tolerance, retain);
      pair.retest(tolerance);
      next.set(key, pair);
      return pair;
    };
    this.#pinned.clear();
    for (const origin of pinned) if (origin.kind === 'error') {
      const a = run.executions.find(e => e.solver.address === origin.solver);
      const b = run.executions.find(e => e.solver.address === origin.reference);
      if (!a || !b) continue;
      const pair = need(a, b, quantityKey(origin.collection, origin.output, origin.unit), origin.anchor, true);
      if (pair) this.#pinned.set(origin, pair);
    }
    const rows: Comparison[] = [];
    if (this.mode !== 'values' && quantity) for (const candidate of this.peers) {
      const row = need(candidate, run.reference, quantity.key, this.angles ? this.anchor : null, this.mode === 'error');
      if (row) rows.push(row);
    }
    for (const pair of next.values()) {
      if (!pair.plot) continue;
      if (this.mode !== 'error' || !rows.includes(pair)) { pair.plot.clear(); continue; }
      const y = pair.project(this.measure);
      pair.plot.show({ x: null, y, color: null, basis: 'value', reference: null, canFillToZero: true,
        ...by && { band: { by, quantity: y } } });
    }
    const removed = this.active.filter(pair => next.get(pair.key) !== pair);
    this.rows = rows;
    this.active = [...next.values()];
    if (removed.length) {
      for (const pair of removed) pair.freeze();
      run.playhead.afterSwap(run.playhead, () => Promise.all(removed.map(pair => pair.close())));
    }
  }
  resolve(origin: ErrorOrigin) { return this.#pinned.get(origin); }

  report() {
    const { run, quantity } = this;
    return { case: run.caseName, study: run.study, reference: run.reference.solver.name, revision: run.reference.revision,
      referenceState: run.reference.status.state, referenceRange: run.reference.status.progress?.range,
      output: quantity?.output, scope: quantity?.scope,
      unit: quantity?.unit, tolerance: this.tolerance, anchor: this.angles ? this.anchor : null,
      results: this.results.map(({ candidate, row, verdict, error, incomplete }) => ({
        solver: candidate.solver.name, revision: candidate.revision, state: candidate.status.state,
        range: candidate.status.progress?.range, verdict, error, matched: row?.channels.length ?? 0, total: row?.total,
        // The element furthest off, as the case and the table beside this report name it.
        incomplete, durationSeconds: row?.duration, ...row?.stats, worst: row?.worst && channelLabel(row.worst),
      })) };
  }
  close() { return Promise.all(this.active.map(row => row.close())); }
}
