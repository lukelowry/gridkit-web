import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fixture from './small.case.json' with { type: 'json' };
import type { Case } from 'formats';

export const parseCase = (text: string): Case => JSON.parse(text);
const root = join(import.meta.dirname, '../../..');
const output = join(root, 'node_modules/.cache/gridkit');
const binary = join(output, 'gconnect.exe');
/** Builds the compiler the fixtures go through: what a test run sets up before its first test. */
export default function buildCompiler() {
  mkdirSync(output, { recursive: true });
  execFileSync('go', ['build', '-o', binary, './apps/gconnect'], { cwd: root });
}
const cache = new Map<string, Buffer<ArrayBuffer>>();

/** Test fixtures go through the shipping compiler, including the portable file framing. */
export function compile(kind: string, value: unknown, owner: unknown = fixture) {
  const model = JSON.stringify(kind === 'case' ? value : owner);
  const source = JSON.stringify(value);
  const key = kind + model + source;
  const cached = cache.get(key);
  if (cached) return cached;
  const dir = mkdtempSync(join(tmpdir(), 'compile-test-'));
  try {
    const paths = ['test.case.json'];
    writeFileSync(join(dir, paths[0]!), model);
    if (kind !== 'case') {
      paths.push('test.' + kind + '.json');
      writeFileSync(join(dir, paths[1]!), source);
    }
    execFileSync(binary, ['compile', ...paths], { cwd: dir, stdio: 'pipe' });
    const file = readFileSync(join(dir, 'test.' + kind + '.msgpack'));
    cache.set(key, file);
    return file;
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function compiledFile(name: string, value: unknown, owner?: unknown) {
  return new File([compile(name.split('.').at(-2)!, value, owner)], name, { type: 'application/msgpack' });
}
