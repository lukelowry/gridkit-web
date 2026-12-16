import { fileURLToPath } from 'node:url';

const adapter = process.env.SOLVER_ADAPTER ?? 'gridkit';
if (!/^[a-z][a-z0-9-]*$/.test(adapter)) throw new Error('Invalid SOLVER_ADAPTER.');
export const build = {
  adapter,
  entry: fileURLToPath(new URL(`./adapters/${adapter}/index.ts`, import.meta.url)),
};
