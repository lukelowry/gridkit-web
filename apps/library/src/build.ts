import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inventoryFile } from 'library';
import { scan } from './filesystem.ts';

// A plain HTTP host needs the same index a live library serves. Only touch the named staging directory.
const folder = process.argv[2] || process.env.LIBRARY_ROOT;
if (!folder) throw new Error('Supply the directory of library files to serve.');
const root = await realpath(folder);
const catalog = await scan(root);
await writeFile(join(root, inventoryFile), JSON.stringify(catalog) + '\n');
