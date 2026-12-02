import { namedFiles } from '../files.js';
import { SolverError, type Engine, type RunId } from '../index.js';
import type { Backend, Report } from '../serve.js';
import { settingsOf } from './engine.js';
import { Host, type HostDeps } from './host.js';

/** What the in-page solver runs on: somewhere to keep each recording, GridKit, and its versions. */
export type Side = Omit<HostDeps, 'status'> & { readonly engine: Engine };

/**
 * GridKit in this page as a solver's backend: one run at a time, its rows kept in `side`'s files and read back as the solver
 * service reads them. Its log is a link the browser downloads; its recording is written as CSV only when asked.
 */
export function wasmBackend({ engine, ...side }: Side, report: Report): Backend {
  /** Each run held: its log once it ends, and the links made of it, released with the run. */
  const held = new Map<RunId, { log?: string; links: string[] }>();
  /** The files solver files name, by name, kept while the last run names them: a file is asked for only where it is not held. */
  let named = new Map<string, Blob>();
  const host = new Host({ ...side, status(run, status, log) {
    const kept = held.get(run);
    if (kept && log !== undefined) kept.log = log;
    report.status(run, status);
  } });
  const release = (run: RunId) => {
    for (const link of held.get(run)?.links ?? []) URL.revokeObjectURL(link);
    held.delete(run);
  };
  const logLink = (run: RunId) => {
    const kept = held.get(run), text = kept?.log;
    if (!kept || text === undefined) throw new SolverError('unavailable', 'This run has not ended.');
    const href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
    kept.links.push(href);
    return href;
  };
  return {
    engine,
    async start(run, solver, file, signal) {
      const staged = new Map<string, Blob>();
      try {
        await host.start(run, signal, async () => {
          for (const name of new Set(namedFiles(solver).values())) {
            staged.set(name, named.get(name) ?? await file(name));
          }
          held.set(run, { links: [] });
          return { solver: settingsOf(solver), files: Object.fromEntries(staged) };
        });
      } catch (cause) {
        release(run);
        throw cause;
      }
      named = staged;
      for (const other of held.keys()) if (other !== run) release(other);
    },
    cancel: run => host.cancel(run),
    rows: (run, query) => host.rows(run, query),
    entries: (run, query) => host.entries(run, query),
    async artifact(run, name) {
      return name === 'results' ? { header: {}, parts: host.csv(run) } : { header: { href: logLink(run) }, parts: [] };
    },
    close() {
      for (const run of [...held.keys()]) release(run);
      named.clear();
    },
  };
}
