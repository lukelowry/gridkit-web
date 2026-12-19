import type { Backend, Report } from '../transport/server.js';
import { engineStudy } from './engine.js';
import { Host, type HostDeps } from './host.js';

/** What the in-page solver runs on: somewhere to keep each recording, GridKit, and its versions. */
export type Side = Omit<HostDeps, 'status'> & { readonly info: unknown };

export function wasmBackend({ info, ...side }: Side, report: Report): Backend {
  let named = new Map<string, Blob>();
  const host = new Host({ ...side, status: report.status });
  return {
    info,
    async start(run, solver, file, signal) {
      const staged = new Map<string, Blob>();
      await host.start(run, signal, async () => {
        const { settings, names } = engineStudy(solver);
        for (const name of names) {
          staged.set(name, named.get(name) ?? await file(name));
        }
        return { solver: settings, files: Object.fromEntries(staged) };
      });
      named = staged;
    },
    cancel: run => host.cancel(run),
    recordings: host.recordings,
    close() {
      host.close();
      named.clear();
    },
  };
}
