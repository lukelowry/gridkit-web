import { casesIn, libraryFileUrl, openLibrary } from 'library';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { solverRoutes } from '../container.ts';
import headers from '../headers.json' with { type: 'json' };

/** The running stack's UI container, as its Caddyfile serves the UI and mounts each service beside it: `pnpm smoke`. */
const page = new URL('/', process.env.GRIDKIT_SMOKE_ORIGIN ?? 'http://127.0.0.1:8080').href;
const mounted = (name: string) => new URL(`api/${name}/`, page).href;

describe('the UI container', () => {
  it('serves the UI with its browser policy and what it says to it, and mounts its services alone', async () => {
    const answer = await fetch(page);
    expect(answer.status).toBe(200);
    for (const [name, value] of Object.entries(headers)) expect(answer.headers.get(name)).toBe(value);
    const config = await (await fetch(new URL('config.json', page))).json();
    const source = await readFile(new URL('../../../compose.yaml', import.meta.url), 'utf8');
    const routes = solverRoutes(source);
    const profiles = new Set(process.env.COMPOSE_PROFILES?.split(','));
    const running = process.env.GRIDKIT_SMOKE_ORIGIN ? profiles : new Set(execFileSync('docker',
      ['compose', '--profile', '*', 'ps', '--status', 'running', '--services'], { encoding: 'utf8' }).trim().split(/\s+/));
    const enabled = routes.filter(({ id, activation }) => activation === 'always' || (activation === 'host' ? profiles : running).has(id));
    expect(config).toEqual({ library: 'api/library/', solvers: enabled.map(route => route.solver) });
    for (const route of routes) if (!enabled.includes(route))
      expect((await fetch(mounted('solvers/' + route.id))).status).toBe(404);
    expect((await fetch(new URL('assets/missing.js', page))).status).toBe(404);
    expect((await fetch(new URL('api/missing/', page))).status).toBe(404);
    for (const { base } of config.solvers) {
      const root = new URL(base, page);
      expect((await fetch(new URL('runs/missing', root), { headers: { Origin: 'https://foreign.test' } })).status).toBe(403);
      expect((await fetch(root)).headers.get('Solver-Manifest')).toMatch(/^[a-f0-9]{64}$/);
    }
    expect((await fetch(mounted('solvers/unknown'))).status).toBe(404);
  });

  // Whatever library the stack names, through the UI's own client: the local folder, or a bucket on Cloudflare.
  it('mounts its library, read-only, whose cases open as any case file does', async () => {
    const library = (await openLibrary(mounted('library')))!;
    expect(library).not.toBeNull();
    const cases = casesIn(library.inventory.files);
    expect(cases.length, 'The library holds a case to open.').toBeGreaterThan(0);
    // The smallest, so the check stays quick whatever the library holds.
    const smallest = cases.reduce((least, entry) => entry.size < least.size ? entry : least);
    expect((await library.read(smallest.path)).size).toBe(smallest.size);
    const url = libraryFileUrl(mounted('library'), smallest.path);
    const file = await fetch(url);
    expect(file.headers.get('cache-control')).toBe('no-cache');
    expect((await fetch(url, { headers: { 'If-None-Match': file.headers.get('etag')! } })).status).toBe(304);
    const write = await fetch(url, { method: 'PUT', body: '{}' });
    expect(write.status).toBe(405);
    expect(await write.json()).toMatchObject({ code: 'read-only' });
    expect(await (await fetch(`${mounted('library')}missing.case.json`)).json()).toMatchObject({ code: 'missing' });
    expect((await fetch(mounted('library'), { headers: { Origin: 'https://foreign.test' } })).status).toBe(403);
  });
});
