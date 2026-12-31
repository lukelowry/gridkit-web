import { openGridKit } from 'gridkit';
import { LibraryError, createLibrary } from 'library';
import { siteSettings } from './config.js';
import type { Services } from './workspace.svelte.js';

/** What the site at `base` offers, by one request for its settings. */
export function services(base: URL): Services {
  const config = siteSettings(new URL('config.json', base));
  return {
    caseWorker: () => new Worker(new URL('./case.worker.ts', import.meta.url), { type: 'module' }),
    async renderer() {
      const { renderer, rendererIssue } = await config();
      if (rendererIssue) throw new Error(rendererIssue);
      return renderer ?? {};
    },
    async library() {
      const { library, libraryIssue } = await config();
      if (libraryIssue) throw new LibraryError('unsupported', libraryIssue);
      return library === null ? null : createLibrary(new URL(library));
    },
    async solver(signal) {
      return openGridKit((await config()).solver, () => new Worker(new URL('./run.worker.ts', import.meta.url), { type: 'module' }), signal);
    },
  };
}
