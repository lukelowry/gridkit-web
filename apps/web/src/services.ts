import { LibraryError, openLibrary } from 'library';
import { openSolver } from 'solver';
import type { Services, SolverChoice } from 'workspace';
import { siteSettings, siteSolver, type SiteSolver } from './config.js';

/** All connections share a single site settings request. A disabled service starts no work. */
export function services(base: URL): Services {
  const config = siteSettings(new URL('config.json', base));
  function choice({ name, kind, address }: SiteSolver): SolverChoice {
    return { name, address, open: signal => openSolver({ kind, address }, signal) };
  }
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
    async solvers() { return (await config()).solvers.map(choice); },
    httpSolver(name, address) {
      return choice(siteSolver(name, 'http', new URL(address), base));
    },
  };
}
