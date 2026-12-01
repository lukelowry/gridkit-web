import { namedFiles } from '../files.js';
import { SolverError, type ArtifactName, type Engine, type RunId } from '../index.js';
import type { Backend, Report } from '../serve.js';
import { settingsOf } from './engine.js';
import { Host, type HostDeps } from './host.js';

/** What the in-page solver runs on: somewhere to keep each recording, GridKit, and its versions. */
export type Side = Omit<HostDeps, 'status'> & { readonly engine: Engine };

/**
 * GridKit in this page as a solver's backend: one run at a time, its rows kept in `side`'s files and read back as the solver
 * service reads them. Its log and settings are links the browser downloads; its recording is written as CSV only when asked.
 */
export function wasmBackend({ engine, ...side }: Side, report: Report): Backend {
  /** What each run held offers besides its recording, and the links made of it, released with the run. */
  const held = new Map<RunId, { settings: string; log?: string; links: string[] }>();
  /** The files solver files name, by name, kept while the last run names them: a file is asked for only where it is not held. */
  const named = new Map<string, Blob>();
  const host = new Host({ ...side, status(run, status, log) {
    const kept = held.get(run);
    if (kept && log !== undefined) kept.log = log;
    report.status(run, status);
  } });
  const release = (run: RunId) => {
    for (const link of held.get(run)?.links ?? []) URL.revokeObjectURL(link);
    held.delete(run);
  };
  const link = (run: RunId, name: Exclude<ArtifactName, 'results'>) => {
    const kept = held.get(run), text = name === 'log' ? kept?.log : kept?.settings;
    if (!kept || text === undefined) throw new SolverError('unavailable', 'This run has not ended.');
    const href = URL.createObjectURL(new Blob([text], { type: name === 'log' ? 'text/plain' : 'application/json' }));
    kept.links.push(href);
    return href;
  };
  return {
    engine,
    async start(run, solver, file, signal) {
      const names = new Set(namedFiles(solver).values());
      for (const name of names) if (!named.has(name)) named.set(name, await file(name));
      signal.throwIfAborted();
      const settings = settingsOf(solver);
      held.set(run, { settings: JSON.stringify(settings, null, 2), links: [] });
      try { await host.start(run, { solver: settings, files: Object.fromEntries([...names].map(name => [name, named.get(name)!])) }); }
      catch (cause) { release(run); throw cause; }
      // Starting a run retired the one before it, and the files only that one named.
      for (const other of [...held.keys()]) if (other !== run) release(other);
      for (const name of [...named.keys()]) if (!names.has(name)) named.delete(name);
    },
    cancel: run => host.cancel(run),
    rows: (run, query) => host.rows(run, query),
    entries: (run, query) => host.entries(run, query),
    async artifact(run, name) {
      return name === 'results' ? { header: {}, parts: host.csv(run) } : { header: { href: link(run, name) }, parts: [] };
    },
    close() {
      for (const run of [...held.keys()]) release(run);
      named.clear();
    },
  };
}
