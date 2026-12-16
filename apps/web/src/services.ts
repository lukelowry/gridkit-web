import { openLibrary } from 'library';
import { connectService, connectWasm } from 'solver';
import type { Services, SolverChoice } from 'workspace';
import { siteSettings, solverAddress, type Config } from './config.js';

/** All connections share a single site settings request. A disabled service starts no work. */
export function services(base: URL): Services {
  const config = siteSettings(new URL('config.json', base));
  function choice(item: Config['solvers'][number]): SolverChoice {
    const { name } = item, address = solverAddress(item, base);
    if (item.kind === 'wasm')
      return { name, address, open: signal => connectWasm({ module: address }, signal) };
    return { name, address, open: signal => connectService({ base: address }, signal) };
  }
  return {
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
    async solvers() { return (await config()).solvers.map(choice); },
    service(name, address) {
      return choice({ kind: 'service', name, base: new URL(address).href });
    },
  };
}
