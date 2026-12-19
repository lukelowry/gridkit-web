import type { Host } from '../src/workspace.svelte.js';

/** A page for tests: it keeps `kept` in place of the browser's storage, matches no media query, and draws each color as named. */
export function testHost(kept: Record<string, string> = {}): Host {
  const stored = new Map(Object.entries(kept));
  return {
    colors: tokens => ({ ...tokens }),
    focus() {},
    async download() {},
    storage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, value); } },
    media: () => ({ current: false }),
  };
}
