import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openReader, type NamedFile, type ResultReader, type RunUpdate, type Solver, type SolverFile } from '../src/index.js';

/** A study for the solver under test: its solver file, the files it names, and some columns it records. */
export interface Study { readonly solver: SolverFile; readonly files: readonly NamedFile[]; readonly columns: readonly string[] }
/** What a solver is held to the contract with. Each study asked for names files no solver has been given yet. */
export interface Subject {
  connect(): Promise<Solver>;
  /** A study that records some rows, then completes. */
  quick(): Promise<Study>;
  /** A study that records, and goes on until it is cancelled. */
  long(): Promise<Study>;
}

async function last(updates: AsyncIterable<RunUpdate>) {
  let final: RunUpdate | undefined;
  for await (const update of updates) final = update;
  return final!;
}
async function reading<T>(reader: ResultReader, read: (reader: ResultReader) => Promise<T>) {
  try { return await read(reader); } finally { reader.close(); }
}

/** Holds a solver to what the UI relies on, wherever GridKit runs and wherever its results are kept. */
export function conformance(name: string, subject: Subject, timeout = 120_000) {
  describe(`${name} meets the solver contract`, { timeout }, () => {
    let solver: Solver;
    const signal = () => AbortSignal.timeout(timeout);
    beforeAll(async () => { solver = await subject.connect(); });
    afterAll(() => solver?.close());

    it('runs a study to completion, says how far it got as it goes, and reads it back whole', async () => {
      const study = await subject.quick(), { columns } = study, run = solver.start(study.solver, study.files), states: string[] = [];
      let rows = 0;
      for await (const update of run.updates()) {
        states.push(update.state);
        if (update.progress) { expect(update.progress.rows).toBeGreaterThanOrEqual(rows); rows = update.progress.rows; }
      }
      expect(states[0]).toBe('preparing');
      expect(states.at(-1)).toBe('completed');
      expect(rows).toBeGreaterThan(0);
      await reading(openReader(await run.results()), async reader => {
        const { rows: recorded, state, samples } = await reader.rows({ columns, from: 0, maxBytes: 8 << 20 }, signal());
        expect({ recorded, state, first: samples.first }).toEqual({ recorded: rows, state: 'completed', first: 0 });
        expect(samples.times.length).toBeGreaterThan(0);
        expect(samples.values).toHaveLength(samples.times.length * columns.length);
        for (let i = 1; i < samples.times.length; i++) expect(samples.times[i]).toBeGreaterThanOrEqual(samples.times[i - 1]!);
        // Starting by time and by index must honor the same stride at the end of a recording.
        const from = rows - 2;
        const tail = { columns, every: 2, count: 2, maxBytes: 16 * (1 + columns.length) };
        const indexed = await reader.rows({ ...tail, from }, signal());
        const timed = await reader.rows({ ...tail, at: indexed.samples.times[0]! }, signal());
        expect(indexed.samples.times).toHaveLength(1);
        expect(timed.samples).toEqual(indexed.samples);
        // A coarse level holds the run's whole buckets: the rows past them are read from level 0.
        const buckets = Math.floor(rows / 8), { block } = await reader.entries({ columns, level: 1, first: 0, count: buckets, maxBytes: 8 << 20 }, signal());
        expect(block.kind === 'envelope' && [block.starts.length, block.starts[0], block.ends.at(-1)]).toEqual([buckets, samples.times[0], samples.times[8 * buckets - 1]]);
        await expect(reader.rows({ columns: ['no such column'], maxBytes: 4096 }, signal())).rejects.toMatchObject({ code: 'invalid' });
      });
      expect((await run.artifacts).map(artifact => artifact.name).sort()).toEqual(['log', 'results', 'solver']);
    });

    it('asks for a file only where it does not hold it: another run of the same files sends its solver file alone', async () => {
      const study = await subject.quick();
      let opened = 0;
      const files = study.files.map(({ name, open }) => ({ name, open: () => { opened++; return open(); } }));
      expect((await last(solver.start(study.solver, files).updates())).state).toBe('completed');
      expect(opened).toBe(files.length);
      expect((await last(solver.start(study.solver, files).updates())).state).toBe('completed');
      expect(opened).toBe(files.length);
    });

    it('refuses a run that names a file it was not given, and one that names a path', async () => {
      const study = await subject.quick();
      await expect(last(solver.start({ ...study.solver, state_file: 'absent.state.json' }, study.files).updates())).rejects.toMatchObject({ code: 'missing' });
      await expect(last(solver.start({ ...study.solver, state_file: '../absent.state.json' }, study.files).updates())).rejects.toMatchObject({ code: 'invalid' });
    });

    it('refuses a second study while one runs, and cancels one with what it recorded still readable', async () => {
      const long = await subject.long(), run = solver.start(long.solver, long.files);
      for await (const update of run.updates()) if ((update.progress?.rows ?? 0) > 0) break;
      await expect(last(solver.start(long.solver, long.files).updates())).rejects.toMatchObject({ code: 'busy' });
      await run.cancel();
      const final = await last(run.updates());
      expect(final.state).toBe('cancelled');
      expect(final.progress?.rows).toBeGreaterThan(0);
      const { state, samples } = await reading(openReader(await run.results()),
        reader => reader.rows({ columns: long.columns, from: 0, count: 1, maxBytes: 8 << 20 }, signal()));
      expect({ state, read: samples.times.length }).toEqual({ state: 'cancelled', read: 1 });
    });

    it('retires a run once the next starts', async () => {
      const study = await subject.quick(), { columns } = study, first = solver.start(study.solver, study.files);
      await last(first.updates());
      await reading(openReader(await first.results()), async reader => {
        expect((await last(solver.start(study.solver, study.files).updates())).state).toBe('completed');
        await expect(reader.rows({ columns, from: 0, maxBytes: 8 << 20 }, signal())).rejects.toMatchObject({ code: 'expired' });
      });
    });
  });
}
