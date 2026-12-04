import { tick } from 'svelte';
import type { CaseDocument } from '@gridkit/library';
import type { Connection } from '../services/connection.svelte.js';
import type { Solver } from '@gridkit/solver';
import type { ResultPolicy } from './result-policy.js';
import { RunSession, type RunPreferences } from './run.svelte.js';
import type { StateFile, Study, WantedOutput } from '@gridkit/library/gridkit';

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

  start(document: CaseDocument, caseFile: string, state: StateFile | null, study: Study, wanted: readonly WantedOutput[]) {
    const client = this.solver.value;
    if (!client || this.busy) return;
    if (this.run && this.run.document !== document) this.close();
    const previous = this.shown;
    this.#preparing?.close();
    if (previous) this.#remember(previous);
    // The solver still holds the old run while the next one's inputs are read.
    const next = new RunSession(client, document, caseFile, state, study, wanted, this.#carried, this.resultPolicy(),
      previous?.selection, run => this.#present(run), () => this.solver.reconnect(client), () => {
        if (this.#submitted !== previous) this.#submitted?.close();
        previous?.freeze();
        this.#submitted = next;
        this.#preparing = null;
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

  #remember(run: RunSession) { this.#carried = { basis: run.basis, speed: run.playhead.speed }; }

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
  async stop() {
    this.#preparing?.close();
    this.#preparing = null;
    const run = this.#submitted;
    await run?.stop();
    if (run === this.run) this.close();
  }
}
