import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = import.meta.dirname;
const installed = readdirSync(root, { withFileTypes: true })
  .filter(item => item.isDirectory() && existsSync(join(root, item.name, 'index.ts')))
  .map(item => item.name);
const selected = process.env.SOLVER_APP || (installed.length === 1 && installed[0]);
if (!selected || !installed.includes(selected)) throw new Error('Set SOLVER_APP to one of ' + installed.join(', '));
export const solverRoot = join(root, selected);
