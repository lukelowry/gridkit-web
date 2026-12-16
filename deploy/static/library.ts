import { realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inventoryFile } from '@gridkit/library/layout';
import { filesystem } from '@gridkit/library-service/filesystem';
import { inventory } from '@gridkit/library-service';

// A plain HTTP host needs the same index a live library serves. Only touch the named staging directory.
const folder = process.argv[2];
if (!folder) throw new Error('Supply the directory of library files to serve.');
const root = await realpath(folder);
const entries = await filesystem(root).inventory(new AbortController().signal);
await writeFile(join(root, inventoryFile), JSON.stringify(inventory(entries)) + '\n');
