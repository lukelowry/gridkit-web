import type { Solver, TileLimits } from 'solver';
import { untrack } from 'svelte';
import { RunSession, type RunRequest } from './run.svelte.js';

/**
 * The run shown. One started replaces it at once; the network alone stays on the run it draws until the new one has something to draw,
 * so it does not go back to the case between runs.
 */
export class Simulation {
  run = $state.raw<RunSession | null>(null);
  /** The run `run` replaced, kept open while the network still draws it. */
  #replaced = $state.raw<RunSession | null>(null);
  #speed = 1;

  constructor(private readonly solver: () => Promise<Solver>, private readonly limits: TileLimits) {}

  readonly busy = $derived(!!this.run?.busy);
  /** The run the network draws. */
  readonly drawn = $derived.by(() => {
    const { run } = this;
    if (!run) return null;
    if (run.recorded && run.network.ready) return run;
    return !run.recording.error && (run.busy || run.recorded) ? this.#replaced : null;
  });

  start(request: RunRequest) {
    if (this.busy) return;
    const run = new RunSession(this.solver, request, this.limits), { drawn } = this;
    run.clock.speed = this.run?.clock.speed ?? this.#speed;
    for (const old of [this.#replaced, this.run]) if (old !== drawn) old?.close(run.clock);
    drawn?.clock.pause();
    this.#replaced = drawn;
    this.run = run;
    return run;
  }
  /** Closes the run replaced once the network draws another, or none. Called in an effect, which runs again as that changes. */
  handOver() {
    const replaced = this.#replaced;
    if (!replaced || this.drawn === replaced) return;
    untrack(() => {
      this.#replaced = null;
      replaced.close(this.run?.clock);
    });
  }
  close() {
    this.#replaced?.close();
    this.#replaced = null;
    this.#speed = this.run?.clock.speed ?? this.#speed;
    this.run?.close();
    this.run = null;
  }
}
