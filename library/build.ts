// Packs the library for HTTP into a new folder: node library/build.ts <folder>
import { glob, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pack } from '../packages/formats/src/messagepack.ts';
import settings from './library.json' with { type: 'json' };

const out = process.argv[2];
if (!out) throw new Error('Name a new folder for the packed library.');
await mkdir(out);
const files = [];
for await (const source of glob('cases/**/*.{case,state,partition}.json', { cwd: import.meta.dirname })) {
  const path = source.replaceAll('\\', '/').replace(/json$/, 'msgpack'), bytes = pack(await readFile(join(import.meta.dirname, source), 'utf8'));
  await mkdir(dirname(join(out, path)), { recursive: true });
  await writeFile(join(out, path), bytes);
  files.push({ path, size: bytes.length });
}
await writeFile(join(out, 'index.json'), JSON.stringify({ ...settings, files }));
