import type { SolverTarget } from '../solvers.svelte.js';
import type { ResultPolicy } from '../results/result-policy.js';
import type { RunRequest } from '../study/prepare.js';
import { RunSession, type RunPreferences } from './run.svelte.js';

/** Accepted submissions replace the displayed results immediately. */
export class Simulation {
  run = $state.raw<RunSession | null>(null);
  #preferences: RunPreferences = { basis: 'value', speed: 1 };

  constructor(private solvers: () => readonly SolverTarget[], private resultPolicy: () => ResultPolicy,
    private resultsWorker: () => Worker) {}

  get busy() { return !!this.run?.busy; }

  start(request: RunRequest, only?: SolverTarget) {
    const previous = this.run;
    if (only && previous?.matches(request) && (previous.recorded || previous.busy) &&
        (previous.multiple || previous.reference.solver.address !== only.choice.address)) {
      return previous.submit(only, request) ? previous : undefined;
    }
    const targets = only ? [only] : this.solvers();
    if (this.busy || !targets.length) return;
    if (previous && previous.opened !== request.opened) this.close();
    const run = new RunSession(targets, request, this.run?.preferences ?? this.#preferences, this.resultPolicy(), this.resultsWorker);
    if (run.multiple && this.run?.matches(request)) run.comparison.restore(this.run.comparison);
    this.run?.close(run.playhead);
    this.run = run;
    return run;
  }

  close() {
    if (!this.run) return;
    this.#preferences = { basis: this.run.trace.basis, speed: this.run.playhead.speed };
    this.run.close();
    this.run = null;
  }
  cancel() { return this.run?.cancel(); }
}
