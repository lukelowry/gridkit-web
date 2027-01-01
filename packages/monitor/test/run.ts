import { testDocument } from 'formats/test/inputs.ts';
import { testModels } from 'formats/test/models.ts';
import { Simulation, type RunSession } from 'run';
import type { RecordedFields } from 'solver';
import { rows, testSolver, type TestRun } from 'solver/test/solver.ts';
import { vi } from 'vitest';

/** Runs of `source`, whose engines the test speaks for: each column records its place, and one more each second. */
export function testRuns(source: unknown, fields: RecordedFields, request: { readonly duration?: number } = {}) {
  const { solver, run: engine } = testSolver(), document = testDocument(source, testModels);
  const simulation = new Simulation(async () => solver, { packetBytes: 1 << 20, pendingBytes: 4 << 20 });
  let count = 0;
  return {
    document, simulation,
    /** Starts another, which records rows at `times`. */
    async start(...times: number[]): Promise<{ run: RunSession; engine: TestRun; record(...times: number[]): void }> {
      const run = simulation.start({ document, name: 'Case', events: [], duration: 10, offline: [], prepare: async () => ({ solver: {}, files: {} }), ...request })!;
      const own = await engine(count++), record = (...times: number[]) => rows(own, fields, times, (column, time) => column + 1 + time);
      own.hear({ kind: 'fields', source: 'model', fields });
      if (times.length) {
        record(...times);
        await vi.waitFor(() => { if (!run.recorded) throw new Error('Nothing is recorded.'); });
      }
      return { run, engine: own, record };
    },
  };
}
