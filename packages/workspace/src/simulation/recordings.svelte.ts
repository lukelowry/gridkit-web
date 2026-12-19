import { openRecordingFolder, RecordingBudget, type RecordingFolder } from '../results/recording.js';
import { RunFeed } from '../results/feed.svelte.js';
import type { ResultSource } from '../results/client.js';
import { PlotFeed } from '../plot/plot-feed.svelte.js';
import type { Execution } from './execution.svelte.js';
import type { RunSession } from './run.svelte.js';

/** One storage budget and recording directory per study. */
export class Recordings {
  #folder: Promise<RecordingFolder> | undefined;
  #budget: RecordingBudget;

  constructor(private run: RunSession, count: number) {
    this.#budget = new RecordingBudget(run.policy.pendingBytes, count);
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
    await (await this.#folder)?.close();
  }
}
