import { openRecordingFolder, RecordingBudget, type RecordingFolder } from '../results/recording.js';
import { RunFeed } from '../results/feed.svelte.js';
import type { ResultSource } from '../results/client.js';
import { PlotFeed } from '../plot/plot-feed.svelte.js';
import type { SolverTarget } from '../solvers.svelte.js';
import { Execution } from './execution.svelte.js';
import type { RunRequest } from '../study/prepare.js';
import type { RunSession } from './run.svelte.js';

/** Only the latest attempt can replace a solver's recording. Readers stay on the current one until then. */
interface Slot {
  readonly current: Execution;
  readonly attempt: Execution;
}

export class Recordings {
  #slots = $state.raw<readonly Slot[]>([]);
  #next = 0;
  #folder: Promise<RecordingFolder> | undefined;
  #budget: RecordingBudget;
  readonly current = $derived(this.#slots.map(s => s.current));
  readonly attempts = $derived(this.#slots.map(s => s.attempt));
  readonly replacements = $derived(this.#slots.filter(s => s.current !== s.attempt));

  constructor(private run: RunSession, targets: readonly SolverTarget[], request: RunRequest) {
    this.#budget = new RecordingBudget(run.policy.pendingBytes, targets.length);
    this.#slots = targets.map(target => this.#start(target, request));
  }

  #start(target: SolverTarget, request: RunRequest, previous?: Execution): Slot {
    const attempt = new Execution(this.run, target, this.#next++, request);
    return { current: previous ?? attempt, attempt };
  }

  submit(target: SolverTarget, request: RunRequest) {
    const slot = this.#slots.find(s => s.current.solver.address === target.choice.address);
    if (slot?.attempt.busy) return false;
    const next = this.#start(target, request, slot?.current.recorded ? slot.current : undefined);
    this.#slots = slot ? this.#slots.map(s => s === slot ? next : s) : [...this.#slots, next];
    if (slot && slot.attempt !== next.current) this.#release(slot.attempt);
    return true;
  }

  commit() {
    for (const { attempt } of this.replacements) attempt.plot?.update();
    const completed = this.replacements.filter(s => s.attempt.ready);
    if (!completed.length) return false;
    this.#slots = this.#slots.map(s => completed.includes(s) ? { current: s.attempt, attempt: s.attempt } : s);
    for (const slot of completed) this.#release(slot.current);
    return true;
  }

  #release(recording: Execution) {
    const clock = this.run.playhead;
    clock.afterSwap(clock, () => recording.close());
  }

  async open(execution: Execution, data: string, results: ResultSource, failed: (cause: unknown) => void) {
    const folder = await (this.#folder ??= openRecordingFolder().catch(cause => { this.#folder = undefined; throw cause; }));
    const feed = new RunFeed(execution.tables!, {
      results, folder, budget: this.#budget, updated: this.run.advance,
      time: () => this.run.multiple ? 0 : this.run.playhead.time, failed,
    }, data);
    return { feed, plot: new PlotFeed(feed, execution.solver.address) };
  }

  async close() {
    await Promise.allSettled([...this.current, ...this.replacements.map(s => s.attempt)].map(e => e.close()));
    await (await this.#folder)?.close();
  }
}
