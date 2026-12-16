import type { Services } from '@gridkit/workspace';
import { siteSettings } from './config.js';

/** All connections share a single site settings request. A disabled service starts no work. */
export function services(base: URL): Services {
  const config = siteSettings(new URL('config.json', base));
  return {
    async renderer() {
      const site = await config();
      if (site.rendererIssue) throw new Error(site.rendererIssue);
      return site.renderer ?? {};
    },
    async library(signal) {
      const { library } = await config();
      if (!library) return null;
      const { connect } = await import('@gridkit/library/http');
      return connect({ base: new URL(library, base).href }, signal);
    },
    async solver(signal) {
      const { solver } = await config();
      if (!solver) return null;
      if (solver.kind === 'service') {
        const { connect } = await import('@gridkit/solver/http');
        return connect({ base: new URL(solver.base, base).href }, signal);
      }
      const { connect } = await import('@gridkit/solver/wasm');
      return connect({ module: new URL(solver.module, base).href }, signal);
    },
  };
}
