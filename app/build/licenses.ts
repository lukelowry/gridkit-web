import type { Plugin } from 'vite';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const licenses = join(import.meta.dirname, '../../packages/gridkit/node_modules/@birchfieldresearchgroup/gridkit-wasm/licenses');

/** Ships the licenses of GridKit, and of what it is built from, with it. */
export const licensesPlugin: Plugin = {
  name: 'licenses',
  apply: 'build',
  generateBundle() {
    for (const entry of readdirSync(licenses, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      this.emitFile({ type: 'asset', fileName: 'licenses/' + relative(licenses, path).replaceAll('\\', '/'), source: readFileSync(path) });
    }
  },
};
