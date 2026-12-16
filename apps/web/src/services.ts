import { openLibrary } from 'library';
import { connectService } from 'solver';
import { formats, wasm } from '#solver-adapter';
import type { Services } from 'workspace';
import { siteSettings } from './config.js';

/** All connections share a single site settings request. A disabled service starts no work. */
export function services(base: URL): Services {
  const config = siteSettings(new URL('config.json', base));
  return {
    formats,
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
      if (!solver) return null;
      if (solver.kind === 'service') return connectService({ base: new URL(solver.base, base).href }, signal);
      if (!wasm) throw new Error('This solver requires a service.');
      return wasm(new URL(solver.module, base).href, signal);
    },
  };
}
