import { Patch } from 'latkit';
import { outputIds, type Channel } from 'solver';
import { errorMessage } from '../errors.js';
import { groupsOf, groupTable, type Grouping, type PlotData, type Subplot } from '../plot/plot.js';
import { Feed } from '../results/client.js';
import type { ComparisonPlan, ErrorMeasure, Statistics, Tolerance } from '../results/compare.js';
import { openTiles } from '../results/recording.js';
import { byElement, tableOfChannel, type Quantity } from './channels.js';
import type { Execution } from './execution.svelte.js';
import type { RunSession } from './run.svelte.js';

type Mode = 'values' | 'error' | 'validation';
const exact = { absolute: 0, relative: 0 };
interface Settings { by: Grouping | undefined; anchor: string | null; measure: ErrorMeasure; tolerance: Tolerance }

function match(candidate: Quantity, reference: Quantity, by: Grouping | undefined) {
  const peers = byElement(reference);
  const common = candidate.channels.filter(channel => {
    const other = peers.get(channel.element.id);
    return other && other.class === channel.class && tableOfChannel(channel);
  });
  const quantity = { ...candidate, channels: common };
  if (by) {
    const groups = groupsOf(quantity, by), name = groupTable(candidate.key, by);
    const columns = new Map(common.map(c => [c.column, c]));
    const entries = groups.map(group => ({ name, channels: group.columns.map(c => columns.get(c)!) }));
    return { quantity, groups, entries, peers };
  }
  const tables = new Map<string, Channel[]>();
  for (const channel of common) {
    const name = tableOfChannel(channel)!;
    if (!tables.has(name)) tables.set(name, []);
    tables.get(name)!.push(channel);
  }
  return { quantity, groups: undefined, entries: Array.from(tables, ([name, channels]) => ({ name, channels })), peers };
}

/** One candidate and one reference, using the same pair of raw readers for the plot and the report. */
class Comparison {
  readonly channels: readonly Channel[];
  readonly total: number;
  #feed = new Feed();
  #tiles: Awaited<ReturnType<typeof openTiles>> | undefined;
  subplot = $state.raw<Subplot>();
  stats = $state.raw<Statistics>();
  error = $state('');
  done = $state(false);

  readonly reference: Execution;
  constructor(private run: RunSession, readonly candidate: Execution, readonly key: string,
    quantity: Quantity, other: Quantity, { by, anchor, measure, tolerance }: Settings) {
    const reference = this.reference = run.reference;
    const { groups, entries, peers, quantity: matched } = match(quantity, other, by);
    const channels = this.channels = entries.flatMap(entry => entry.channels);
    this.total = quantity.channels.length + other.channels.length - channels.length;
    const origin = anchor === null ? null : channels.findIndex(channel => channel.element.id === anchor);
    if (!channels.length || origin === -1) { this.error = 'No matching channels or reference bus.'; return; }
    const plan: ComparisonPlan = {
      candidate: channels.map(channel => channel.column),
      reference: channels.map(channel => peers.get(channel.element.id)!.column),
      events: run.context.events, angle: quantity.output === outputIds.angle, anchor: origin, tolerance, measure,
      grouped: !!groups, tables: entries.map(({ name, channels }) => ({ name, width: channels.length })),
    };
    this.#feed.start(async signal => {
      const base = new Patch('error-' + candidate.data).axis('Time', 's');
      const tables = groups ? [{ name: entries[0]!.name, ids: groups.map(group => group.id) }]
        : entries.map(({ name, channels }) => ({ name, ids: channels.map(c => c.element.id) }));
      for (const { name, ids } of tables) base.replace(name, ids, { series: candidate.feed!.series(name, ids) });
      const folder = await run.recordings();
      signal.throwIfAborted();
      const tiles = this.#tiles = await openTiles(base, { folder, pendingBytes: run.policy.pendingBytes });
      if (signal.aborted) { await this.close(); return; }
      await candidate.results!.compare(reference.results!, plan, signal, async ({ bytes, stats }) => {
        await tiles.append(bytes);
        signal.throwIfAborted();
        this.stats = stats;
        this.subplot ??= { solver: candidate.solver.address, source: tiles.source, from: null,
          x: null, y: matched, color: null, basis: 'value', reference: null, canFillToZero: false,
          tables: tables.map(t => t.name), ...groups && { groups } };
      });
      this.done = true;
    }, cause => { this.error = errorMessage(cause); });
  }
  get worst() { return this.stats && this.channels[this.stats.worst]; }
  get coverage() { return (this.stats?.seconds ?? 0) / this.total; }
  get duration() {
    const a = this.candidate.status.progress!.range, b = this.reference.status.progress!.range;
    const [start, end] = this.run.timeline;
    return Math.max(a[1], b[1], end) - Math.min(a[0], b[0], start);
  }
  get verdict() {
    const { stats, candidate, reference } = this;
    if (this.error || candidate.error || reference.error) return 'Failed';
    if (candidate.status.state === 'cancelled' || reference.status.state === 'cancelled') return 'Incomplete';
    if (candidate.busy || reference.busy || !this.done) return 'Pending';
    if (!stats?.samples) return 'Incomplete';
    if (stats.violations) return 'Fail';
    const duration = this.duration;
    return stats.missing || !duration || this.channels.length !== this.total || this.coverage < duration * (1 - 1e-9) ? 'Incomplete' : 'Pass';
  }
  freeze() { this.#feed.stop(); }
  close() {
    this.freeze();
    const tiles = this.#tiles;
    this.#tiles = undefined;
    return tiles?.close().catch(cause => console.error('Could not release comparison.', cause));
  }
}

/** Comparisons are only read while requested. Adding a late solver leaves other pairs untouched. */
export class Comparisons {
  mode = $state<Mode>('values');
  measure = $state<ErrorMeasure>('signed');
  anchor = $state<string | null>(null);
  #by: Grouping | undefined;
  #tolerances = new Map<string, Tolerance>();
  tolerance = $state.raw<Tolerance>(exact);
  rows = $state.raw<readonly Comparison[]>([]);
  constructor(private run: RunSession) {}
  get quantity() { return this.run.trace.axes.x ? null : this.run.trace.axes.y; }
  get angles() { return this.quantity?.output === outputIds.angle && this.quantity.channels[0]?.element.collection === 'buses'; }
  get peers() { return this.run.executions.filter(e => e !== this.run.reference); }
  /** The display and the downloaded report share one verdict, also for solvers without any comparable rows. */
  readonly results = $derived(this.peers.map(candidate => {
    const row = this.rows.find(r => r.candidate === candidate), reference = this.run.reference;
    const error = candidate.error || reference.error || row?.error || undefined;
    const verdict = row?.verdict ?? (error ? 'Failed' : candidate.busy || reference.busy ? 'Pending' : 'Unavailable');
    return { candidate, row, verdict, error };
  }));
  readonly plot = $derived.by((): PlotData | undefined => {
    const subplots = this.rows.flatMap(row => row.subplot ? [row.subplot] : []);
    if (!subplots.length || !this.quantity) return;
    return { subplots, baseHz: this.run.context.baseHz, timeline: this.run.timeline, error: this.measure,
      x: null, y: this.quantity, color: null, basis: 'value', reference: null, canFillToZero: false,
      camera: { ...this.run.plotOpening, y: null } };
  });

  configure(options: { mode?: Mode; reference?: Execution; measure?: ErrorMeasure; anchor?: string | null; tolerance?: Tolerance }) {
    if (this.run.frozen) return;
    if (options.reference) this.run.setReference(options.reference);
    if (options.mode) this.mode = options.mode;
    if (options.measure) this.measure = options.measure;
    if (options.anchor !== undefined) this.anchor = options.anchor;
    if (options.tolerance && this.quantity) this.#tolerances.set(this.quantity.key, options.tolerance);
    this.refresh(this.#by);
  }

  refresh(by: Grouping | undefined) {
    this.#by = by;
    const { run, quantity } = this, { reference } = run;
    if (!quantity) this.mode = 'values';
    this.tolerance = quantity ? this.#tolerances.get(quantity.key) ?? exact : exact;
    const anchor = this.angles ? this.anchor : null;
    const settings = { by, anchor, measure: this.measure, tolerance: this.tolerance };
    const key = JSON.stringify([quantity?.key, settings]);
    const other = reference.quantities.find(q => q.key === quantity?.key);
    const next: Comparison[] = [];
    if (this.mode !== 'values' && other) for (const candidate of this.peers) {
      const q = candidate.quantities.find(q => q.key === other.key);
      if (!q || !candidate.feed) continue;
      const existing = this.rows.find(row => row.candidate === candidate && row.reference === reference &&
        row.key === key);
      next.push(existing ?? new Comparison(run, candidate, key, q, other, settings));
    }
    const removed = this.rows.filter(row => !next.includes(row));
    this.rows = next;
    if (removed.length) {
      for (const row of removed) row.freeze();
      void run.playhead.swapped(run.playhead).then(() => { for (const row of removed) row.close(); });
    }
  }
  report() {
    const { run, quantity } = this;
    return { case: run.caseName, study: run.study, reference: run.reference.solver.name, revision: run.reference.revision,
      referenceState: run.reference.status.state, referenceRange: run.reference.status.progress?.range,
      output: quantity?.output, scope: quantity?.scope,
      unit: quantity?.unit, tolerance: this.tolerance, anchor: this.angles ? this.anchor : null,
      results: this.results.map(({ candidate, row, verdict, error }) => ({
        solver: candidate.solver.name, revision: candidate.revision, state: candidate.status.state,
        range: candidate.status.progress?.range, verdict, error, matched: row?.channels.length ?? 0, total: row?.total,
        coverageSeconds: row?.coverage, durationSeconds: row?.duration, ...row?.stats, worst: row?.worst?.element,
      })) };
  }
  freeze() { for (const row of this.rows) row.freeze(); }
  close() { return Promise.all(this.rows.map(row => row.close())); }
}
