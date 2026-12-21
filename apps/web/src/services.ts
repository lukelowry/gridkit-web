import { LibraryError, createLibrary } from 'library';
import { openSolver } from 'solver';
import type { Services } from 'workspace';
import { siteSettings } from './config.js';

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
    async library() {
      const { library, libraryIssue } = await config();
      if (libraryIssue) throw new LibraryError('unsupported', libraryIssue);
      return library === null ? null : createLibrary(new URL(library));
    },
    async solver(signal) {
      return openSolver((await config()).solver, signal);
    },
  };
}
