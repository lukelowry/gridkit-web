import { openLibrary } from 'library';
import { application } from 'virtual:solver';
import type { Services } from 'workspace';
import { siteSettings } from './config.js';

/** All connections share a single site settings request. A disabled service starts no work. */
export function services(base: URL): Services {
  const config = siteSettings(new URL('config.json', base));
  return {
    application,
    caseWorker: () => new Worker(new URL('./case.worker.ts', import.meta.url), { type: 'module' }),
    async renderer() {
      const site = await config();
      if (site.rendererIssue) throw new Error(site.rendererIssue);
      return site.renderer ?? {};
    },
    async library(signal) {
      const { library } = await config();
      if (!library) return null;
      return openLibrary(new URL(library, base), signal);
    },
    async solver(signal) {
      const { solver } = await config();
      return solver ? application.connect(solver, base, signal) : null;
    },
  };
}
