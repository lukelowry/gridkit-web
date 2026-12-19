import type { SolverTarget } from '../solvers.svelte.js';
import type { ResultPolicy } from '../results/result-policy.js';
import type { RunRequest } from '../study/prepare.js';
import { RunSession, type RunPreferences } from './run.svelte.js';

/** The latest submission drives solver controls. Only displayed recordings drive analysis and export. */
export class Simulation {
  latest = $state.raw<RunSession | null>(null);
  shown = $state.raw<RunSession | null>(null);
  #carried: RunPreferences = { basis: 'value', speed: 1 };

  constructor(private solvers: () => readonly SolverTarget[], private resultPolicy: () => ResultPolicy) {}

  get run() { return this.shown ?? this.latest; }
  get busy() { return !!this.latest?.busy; }
  readonly views = $derived(!this.latest ? [] : this.shown && this.shown !== this.latest ? [this.shown, this.latest] : [this.latest]);

  start(request: RunRequest, only?: SolverTarget) {
    const current = only && !this.busy && this.shown?.matches(request) ? this.shown : this.latest;
    if (only && current && (current.recorded || current.busy) && current.matches(request)) {
      if (this.latest !== current) {
        this.latest?.close();
        this.latest = current;
      }
      return current.submit(only, request) ? current : undefined;
    }
    const targets = only ? [only] : this.solvers();
    if (this.busy || !targets.length) return;
    if (this.run && this.run.opened !== request.opened) this.close();
    if (this.latest !== this.shown) this.latest?.close();
    const previous = this.shown;
    if (previous) this.#remember(previous);
    const reference = previous?.reference.solver.address;
    this.latest = new RunSession(targets, request, {
      ...this.#carried, selection: previous?.trace.selection,
      reference: targets.some(t => t.choice.address === reference) ? reference : undefined,
    }, this.resultPolicy(), run => this.#present(run));
    if (previous?.matches(request) && this.latest.multiple) this.latest.comparison.restore(previous.comparison);
    return this.latest;
  }

  #present(next: RunSession) {
    if (next !== this.latest || this.shown === next) return;
    const previous = this.shown;
    if (previous && !next.recordings.current.every(e => e.ready)) return;
    this.shown = next;
    if (previous) next.playhead.afterSwap(previous.playhead, () => previous.close());
  }

  #remember(run: RunSession) { this.#carried = { basis: run.trace.basis, speed: run.playhead.speed }; }

  close() {
    if (this.shown) this.#remember(this.shown);
    for (const run of this.views) run.close();
    this.latest = this.shown = null;
  }
  cancel() { return this.latest?.cancel(); }
}
