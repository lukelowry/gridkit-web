import { tick } from 'svelte';
import type { Connection } from '../connection.svelte.js';
import type { Solver } from 'solver';
import type { ResultPolicy } from '../results/result-policy.js';
import { RunSession, type RunPreferences, type RunRequest } from './run.svelte.js';

/** The latest solver submission and the run whose recordings the views are drawing. */
export class Simulation {
  #submitted = $state.raw<RunSession | null>(null);
  #preparing = $state.raw<RunSession | null>(null);
  shown = $state.raw<RunSession | null>(null);
  #releasePrevious: (() => void) | undefined;
  #carried: RunPreferences = { basis: 'value', speed: 1 };

  constructor(readonly solver: Connection<Solver>, private resultPolicy: () => ResultPolicy) {}

  get available() { return this.solver.value !== null; }
  get run() { return this.#submitted ?? this.#preparing; }
  get busy() { return !!(this.#preparing?.busy || this.#submitted?.busy); }
  get preparationError() { return this.#submitted ? this.#preparing?.error ?? '' : ''; }

  start(request: RunRequest) {
    const client = this.solver.value;
    if (!client || this.busy) return;
    if (this.run && this.run.opened !== request.opened) this.close();
    const previous = this.shown;
    this.#preparing?.close();
    if (previous) this.#remember(previous);
    // The solver still holds the old run while the next one's inputs are read.
    const next = new RunSession(client, request, { ...this.#carried, selection: previous?.trace.selection }, this.resultPolicy(), {
      retain: () => this.solver.retain(client),
      present: run => this.#present(run),
      schemaChanged: () => this.solver.reconnect(client),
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
    if (next !== this.run || (this.shown && (next.error || next.cancelled))) return;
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
    // Keep the old store readable during Latkit's native source swap, even when a view needs another tile.
    const views = [...previous.playhead.views];
    void tick().then(() => Promise.allSettled(views.filter(view => next.playhead.views.has(view))
      .map(view => view.done({ signal: life.signal })))).then(() => { if (!life.signal.aborted) release(); });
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
  cancel() { return (this.#preparing ?? this.#submitted)?.cancel(); }
}
