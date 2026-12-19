import { readFileSync } from 'node:fs';

export const version = readFileSync(new URL('./VERSION', import.meta.url), 'utf8').trim();

export function buildId(revision: string) {
  return version + '+' + revision.slice(0, 12);
}
