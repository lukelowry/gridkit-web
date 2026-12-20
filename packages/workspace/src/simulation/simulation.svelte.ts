import { untrack } from 'svelte';
import type { Solver } from 'solver';
import type { Connection } from '../connection.svelte.js';
import type { ResultPolicy } from '../results/result-policy.js';
import type { RunRequest } from '../study/prepare.js';
import { RunSession, type RunPreferences } from './run.svelte.js';

/**
 * Accepted submissions replace the displayed results immediately. The network alone stays on the run it draws until the new one
 * has frames of its own, so it does not go back to the case between runs.
 */
export class Simulation {
  run = $state.raw<RunSession | null>(null);
  /** The run `run` replaced, kept open while the network still draws it. */
  #replaced = $state.raw<RunSession | null>(null);
  #preferences: RunPreferences = { basis: 'value', speed: 1 };

  constructor(private solver: Connection<Solver>, private resultPolicy: () => ResultPolicy) {}

  get busy() { return !!this.run?.busy; }
  /** The run the network draws: `run` once it has frames, and until then the one it replaced. */
  get drawn() {
    const run = this.run;
    return run?.networkReady ? run : run?.networkPending ? this.#replaced : null;
  }

  start(request: RunRequest) {
    const previous = this.run;
    if (this.busy) return;
    if (previous && previous.opened !== request.opened) this.close();
    const run = new RunSession(this.solver, request, this.run?.preferences ?? this.#preferences, this.resultPolicy());
    const drawn = this.drawn;
    for (const old of [this.#replaced, this.run]) if (old !== drawn) old?.close(run.playhead);
    drawn?.playhead.pause();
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
      replaced.close(this.run?.playhead);
    });
  }

  close() {
    this.#replaced?.close();
    this.#replaced = null;
    if (!this.run) return;
    this.#preferences = { basis: this.run.trace.basis, speed: this.run.playhead.speed };
    this.run.close();
    this.run = null;
  }
  cancel() { return this.run?.cancel(); }
}
