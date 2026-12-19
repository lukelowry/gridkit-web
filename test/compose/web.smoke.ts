import { casesIn, libraryFileUrl, openLibrary } from 'library';
import { describe, expect, it } from 'vitest';
import { headers } from '../../apps/web/build/headers.ts';

/** The running stack's UI container, as its Caddyfile serves the UI and mounts each service beside it: `pnpm smoke`. */
const page = new URL('/', process.env.GRIDKIT_SMOKE_ORIGIN).href;
const mounted = (name: string) => new URL(`api/${name}/`, page).href;

describe('the UI container', () => {
  it('serves the UI with its browser policy and what it says to it, and mounts its services alone', async () => {
    const answer = await fetch(page);
    expect(answer.status).toBe(200);
    for (const [name, value] of Object.entries(headers)) expect(answer.headers.get(name)).toBe(value);
    const config = await (await fetch(new URL('config.json', page))).json();
    expect(config).toEqual({ library: 'api/library/', solvers: expect.arrayContaining([
      { name: 'GridKit', kind: 'http', address: 'api/solvers/gridkit/' },
    ]) });
    expect((await fetch(new URL('assets/missing.js', page))).status).toBe(404);
    expect((await fetch(new URL('api/missing/', page))).status).toBe(404);
    for (const { address, kind, name } of config.solvers) {
      expect(kind, name).toBe('http');
      expect(address, name).toMatch(/^api\/solvers\/[a-z][a-z0-9-]*\/$/);
      const root = new URL(address, page);
      expect((await fetch(new URL('runs/missing', root), { headers: { Origin: 'https://foreign.test' } })).status).toBe(403);
      expect((await fetch(root)).headers.get('Solver-Manifest')).toMatch(/^[a-f0-9]{64}$/);
    }
    expect((await fetch(mounted('solvers/unknown'))).status).toBe(404);
  });

  it('serves the bundled examples through the configured read-only library', async () => {
    const config = await (await fetch(new URL('config.json', page))).json();
    const base = new URL(config.library, page);
    const library = (await openLibrary(base))!;
    expect(library).not.toBeNull();
    const cases = casesIn(library.inventory.files);
    const example = cases.find(entry => entry.path === 'cases/IEEE39/IEEE39.case.json')!;
    expect((await library.read(example.path)).size).toBe(example.size);
    const url = libraryFileUrl(base, example.path);
    const file = await fetch(url);
    expect(file.headers.get('cache-control')).toBe('no-cache');
    expect((await fetch(url, { headers: { 'If-None-Match': file.headers.get('etag')! } })).status).toBe(304);
    const write = await fetch(url, { method: 'PUT', body: '{}' });
    expect(write.status).toBe(405);
    expect(await write.json()).toMatchObject({ code: 'read-only' });
    expect(await (await fetch(new URL('missing.case.json', base))).json()).toMatchObject({ code: 'missing' });
    expect((await fetch(base, { headers: { Origin: 'https://foreign.test' } })).status).toBe(403);
  });
});
