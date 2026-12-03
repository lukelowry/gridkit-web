import { readFile } from 'node:fs/promises';
import { load } from 'latkit';

async function compile(asset: 'latkit/wasm' | 'latkit/jobs') {
  const bytes = await readFile(new URL(import.meta.resolve(asset)));
  return WebAssembly.compile(new Uint8Array(bytes));
}

export async function loadTestLatkit() {
  const [wasm, jobs] = await Promise.all([compile('latkit/wasm'), compile('latkit/jobs')]);
  await load({ wasm, jobs });
}
