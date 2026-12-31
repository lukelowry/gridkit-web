import type { Models, SolverFile } from 'formats';
import { testModels } from 'formats/test/models.ts';
import { vi } from 'vitest';
import type { EngineEvent, Files, RecordedFields } from '../src/engine.js';
import { workerSolver, type Solver } from '../src/run.js';
import { serveRun } from '../src/serve.js';
import { memoryStorage } from '../src/storage.js';
import { columnCount } from '../src/fields.js';

/** A run the test speaks for: what it was given, and what its engine says. */
export interface TestRun { readonly solver: SolverFile; readonly files: Files; readonly stop: () => void; hear(event: EngineEvent): void }

/** A solver whose engines the test speaks for, each run served as its worker serves it. */
export function testSolver(models: Models = testModels): { readonly solver: Solver; readonly runs: readonly TestRun[]; run(index?: number): Promise<TestRun> } {
  const runs: TestRun[] = [];
  const solver = workerSolver({ versions: { GridKit: 'test' }, models, setup: async () => null, worker() {
    const { port1, port2 } = new MessageChannel();
    serveRun<null>(port1, () => ({ run(solver, files, hear) {
      const stop = vi.fn();
      runs.push({ solver, files, hear, stop });
      return { stop };
    } }), async () => memoryStorage());
    return port2;
  } });
  return { solver, runs, run: (index = 0) => vi.waitFor(() => runs[index] ?? Promise.reject(new Error('The engine has not started.'))) };
}
/** Says a row at each of `times`, each value as `value` says of its column and time. */
export function rows(run: TestRun, fields: RecordedFields, times: readonly number[], value: (column: number, time: number) => number) {
  const width = 1 + columnCount(fields);
  run.hear({ kind: 'rows', rows: Float64Array.from({ length: times.length * width }, (_, i) => {
    const time = times[Math.floor(i / width)]!, column = i % width - 1;
    return column < 0 ? time : value(column, time);
  }) });
}
