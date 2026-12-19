import { withInputs, type NamedFile, type SolverFile } from 'formats';
import { openReader, type ResultReader, type RunUpdate, type Solver } from 'solver';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/** A study for the solver under test: its solver file, the files it names, and some columns it records. */
export interface Example { readonly solver: SolverFile; readonly files: readonly NamedFile[]; readonly columns: readonly string[] }
/** What a solver is held to the contract with. Each study asked for names files no solver has been given yet. */
export interface Subject {
  connect(): Promise<Solver>;
  /** A study that records some rows, then completes. */
  quick(solver: Solver): Promise<Example>;
  /** A study that records, and goes on until it is cancelled. */
  long(solver: Solver): Promise<Example>;
}

async function last(updates: AsyncIterable<RunUpdate>) {
  let final: RunUpdate | undefined;
  for await (const update of updates) final = update;
  return final!;
}
async function reading<T>(reader: ResultReader, read: (reader: ResultReader) => Promise<T>) {
  try { return await read(reader); } finally { reader.close(); }
}

/** Holds a solver to what the UI relies on, wherever it runs and wherever its results are kept. */
export function conformance(name: string, subject: Subject, timeout = 120_000) {
  describe(`${name} meets the solver contract`, { timeout }, () => {
    let solver: Solver;
    const signal = () => AbortSignal.timeout(timeout);
    beforeEach(async () => { solver = await subject.connect(); });
    afterEach(() => solver?.close());

    it('describes the connected engine', () => {
      expect(Object.keys(solver.engine).length).toBeGreaterThan(0);
      expect([...solver.models].length).toBeGreaterThan(0);
      expect(solver.revision).toBeTruthy();
    });

    it('runs a study to completion, says how far it got as it goes, and reads it back whole', async () => {
      const study = await subject.quick(solver), { columns } = study, run = solver.start(study.solver, study.files), states: string[] = [];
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
        expect({ recorded, state, first: samples.first, read: samples.times.length }).toEqual({ recorded: rows, state: 'completed', first: 0, read: rows });
        expect(samples.values).toHaveLength(rows * columns.length);
        for (let i = 1; i < samples.times.length; i++) expect(samples.times[i]).toBeGreaterThanOrEqual(samples.times[i - 1]!);
        // From three rows before the end, by index and by its time: as many as a budget of two rows holds.
        const tail = { columns, maxBytes: 16 * (1 + columns.length) }, c = columns.length;
        const indexed = await reader.rows({ ...tail, from: rows - 3 }, signal());
        const timed = await reader.rows({ ...tail, at: indexed.samples.times[0]! }, signal());
        expect(indexed.samples).toEqual({ first: rows - 3, columns, times: samples.times.slice(-3, -1), values: samples.values.slice(-3 * c, -c) });
        expect(timed.samples).toEqual(indexed.samples);
        // Past the end of a run that has ended, a read that would hold answers at once, with nothing.
        const past = await reader.rows({ ...tail, from: rows, wait: true }, signal());
        expect([past.samples.first, past.samples.times.length]).toEqual([rows, 0]);
        for (const query of [{ columns: ['no such column'] }, { columns: [] }, { columns: [columns[0]!, columns[0]!] }, { from: -1 }, { from: 0.5 },
          { at: NaN }, { count: -1 }, { maxBytes: 8 * columns.length }, { maxBytes: (16 << 20) + 1 }])
          await expect(reader.rows({ columns, maxBytes: 4096, ...query }, signal()), JSON.stringify(query)).rejects.toMatchObject({ code: 'invalid' });
      });
      expect((await run.artifacts).map(artifact => artifact.name).sort()).toEqual(['log', 'results']);
    });

    it('asks for a file only where it does not hold it: another run of the same files sends its solver file alone', async () => {
      const study = await subject.quick(solver);
      let opened = 0;
      const files = study.files.map(({ name, open }) => ({ name, open: () => { opened++; return open(); } }));
      expect((await last(solver.start(study.solver, files).updates())).state).toBe('completed');
      expect(opened).toBe(files.length);
      expect((await last(solver.start(study.solver, files).updates())).state).toBe('completed');
      expect(opened).toBe(files.length);
    });

    it('refuses a run that names a file it was not given, and one that names a path', async () => {
      const study = await subject.quick(solver);
      await expect(last(solver.start(withInputs(study.solver, { case: 'absent.case.msgpack' }), study.files).updates())).rejects.toMatchObject({ code: 'missing' });
      await expect(last(solver.start(withInputs(study.solver, { case: '../absent.case.msgpack' }), study.files).updates())).rejects.toMatchObject({ code: 'invalid' });
    });

    it('refuses a second study while one runs, and cancels one with what it recorded still readable', async () => {
      const long = await subject.long(solver), run = solver.start(long.solver, long.files);
      try {
        for await (const update of run.updates()) if (update.progress?.rows) break;
        await expect(last(solver.start(long.solver, long.files).updates())).rejects.toMatchObject({ code: 'busy' });
      } finally { await run.cancel(); }
      const final = await last(run.updates());
      expect(final.state).toBe('cancelled');
      expect(final.progress?.rows).toBeGreaterThan(0);
      const { state, samples } = await reading(openReader(await run.results()),
        reader => reader.rows({ columns: long.columns, from: 0, count: 1, maxBytes: 8 << 20 }, signal()));
      expect({ state, read: samples.times.length }).toEqual({ state: 'cancelled', read: 1 });
    });

    it('keeps completed recordings through a rerun and lets existing readers finish after release', async () => {
      const study = await subject.quick(solver), { columns } = study, first = solver.start(study.solver, study.files);
      await last(first.updates());
      const second = solver.start(study.solver, study.files);
      expect((await last(second.updates())).state).toBe('completed');
      const query = { columns, count: 1, maxBytes: 8 << 20 };
      await reading(openReader(await first.results()), async reader => {
        const before = await reader.rows(query, signal());
        await Promise.all([first.release(), first.release()]);
        await expect(first.results()).rejects.toMatchObject({ code: 'expired' });
        expect(await reader.rows(query, signal())).toEqual(before);
      });
      await reading(openReader(await second.results()), async reader => {
        expect((await reader.rows(query, signal())).samples.times).toHaveLength(1);
      });
      await second.release();
    });
  });
}
