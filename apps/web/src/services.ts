import { LibraryError, openLibrary } from 'library';
import { openSolver } from 'solver';
import type { Services } from 'workspace';
import { siteSettings, solverAddress } from './config.js';

/** All connections share a single site settings request. A disabled service starts no work. */
export function services(base: URL): Services {
  const config = siteSettings(new URL('config.json', base));
  return {
    caseWorker: () => new Worker(new URL('./case.worker.ts', import.meta.url), { type: 'module' }),
    async renderer() {
      const site = await config();
      if (site.rendererIssue) throw new Error(site.rendererIssue);
      return site.renderer ?? {};
    },
    async library(signal) {
      const { library, libraryIssue } = await config();
      if (libraryIssue) throw new LibraryError('unsupported', libraryIssue);
      return library === null ? null : openLibrary(library, signal);
    },
    async solvers() {
      return (await config()).solvers.map(({ name, kind, address }) => ({
        name, address, open: signal => openSolver({ kind, address }, signal),
      }));
    },
    httpSolver(url) {
      const address = solverAddress('http', new URL(url), base);
      return { address, open: signal => openSolver({ kind: 'http', address }, signal) };
    },
  };
}
