import type { SelectedSolver } from '../solvers.svelte.js';
import type { ResultPolicy } from '../results/result-policy.js';
import { RunSession, type RunPreferences, type RunRequest } from './run.svelte.js';

/** The latest solver submission and the run whose recordings the views are drawing. */
export class Simulation {
  #submitted = $state.raw<RunSession | null>(null);
  #preparing = $state.raw<RunSession | null>(null);
  shown = $state.raw<RunSession | null>(null);
  #releasePrevious: (() => void) | undefined;
  #carried: RunPreferences = { basis: 'value', speed: 1 };

  constructor(private selected: () => readonly SelectedSolver[], private resultPolicy: () => ResultPolicy) {}

  get run() { return this.#submitted ?? this.#preparing; }
  /** Includes a new submission before the first solver accepts it. */
  get latest() { return this.#preparing ?? this.#submitted; }
  get busy() { return !!(this.#preparing?.busy || this.#submitted?.busy); }
  get preparationError() { return this.#submitted ? this.#preparing?.error ?? '' : ''; }

  start(request: RunRequest) {
    const targets = this.selected();
    if (!targets.length || this.busy) return;
    if (this.run && this.run.opened !== request.opened) this.close();
    const previous = this.shown;
    this.#preparing?.close();
    if (previous) this.#remember(previous);
    // The solver still holds the old run while the next one's inputs are read.
    const next = new RunSession(targets, request, { ...this.#carried, selection: previous?.trace.selection }, this.resultPolicy(), {
      present: run => this.#present(run),
      submitted: () => {
        if (this.#submitted !== previous) this.#submitted?.close();
        previous?.freeze();
        this.#submitted = next;
        this.#preparing = null;
      },
    });
    this.#preparing = next;
    return next;
  }

  #present(next: RunSession) {
    if (next !== this.run || (this.shown && (next.failed || next.cancelled || !next.plot && next.error))) return;
    const previous = this.shown;
    this.shown = next;
    if (!previous) return;
    this.#releasePrevious?.();
    const life = new AbortController();
    const release = this.#releasePrevious = () => {
      life.abort();
      previous.close();
      this.#releasePrevious = undefined;
    };
    void previous.playhead.swapped(next.playhead, life.signal).then(() => { if (!life.signal.aborted) release(); });
  }

  #remember(run: RunSession) { this.#carried = { basis: run.trace.basis, speed: run.playhead.speed }; }

  close() {
    this.#releasePrevious?.();
    this.#preparing?.close();
    this.#preparing = null;
    if (this.shown) this.#remember(this.shown);
    if (this.run !== this.shown) this.run?.close();
    this.shown?.close();
    this.#submitted = this.shown = null;
  }
  cancel() { return this.latest?.cancel(); }
}
