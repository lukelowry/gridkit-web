import { tick } from 'svelte';
import type { CaseDocument } from '@gridkit/library';
import type { Connection } from '../services/connection.svelte.js';
import type { Solver } from '@gridkit/solver';
import type { ResultPolicy } from './result-policy.js';
import { RunSession, type RunPreferences } from './run.svelte.js';
import type { StateFile, Study, WantedOutput } from '@gridkit/library/gridkit';

/** The latest solver submission and the run whose recordings the views are drawing. */
export class Simulation {
  run = $state.raw<RunSession | null>(null);
  shown = $state.raw<RunSession | null>(null);
  #releasePrevious: (() => void) | undefined;
  #carried: RunPreferences = { basis: 'value', band: null, speed: 1 };

  constructor(readonly solver: Connection<Solver>, private resultPolicy: () => ResultPolicy) {}

  get available() { return this.solver.value !== null; }
  get busy() { return this.run?.busy ?? false; }

  start(document: CaseDocument, caseFile: string, state: StateFile | null, study: Study, wanted: readonly WantedOutput[]) {
    const client = this.solver.value;
    if (!client || this.busy) return;
    if (this.run && this.run.document !== document) this.close();
    const previous = this.shown;
    if (this.run && this.run !== previous) this.run.close();
    if (previous) {
      this.#remember(previous);
      previous.freeze();
    }
    this.run = new RunSession(client, document, caseFile, state, study, wanted, this.#carried, this.resultPolicy(),
      previous?.selection, next => this.#present(next));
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

  #remember(run: RunSession) { this.#carried = { basis: run.basis, band: run.band, speed: run.playhead.speed }; }

  close() {
    this.#releasePrevious?.();
    if (this.shown) this.#remember(this.shown);
    if (this.run !== this.shown) this.run?.close();
    this.shown?.close();
    this.run = this.shown = null;
  }
  async stop() {
    const run = this.run;
    await run?.stop();
    if (run === this.run) this.close();
  }
}
