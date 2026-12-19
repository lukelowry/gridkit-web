import { request } from 'node:http';
import { portableFile } from '../../packages/solver/src/model/messagepack.ts';
import { createLibrary } from 'library';
import { describe, expect, it } from 'vitest';
import { headers } from '../../apps/web/build/headers.ts';

/** The running stack's UI container, as its Caddyfile serves the UI and mounts each service beside it: `pnpm smoke`. */
const page = new URL('/', process.env.GRIDKIT_SMOKE_ORIGIN).href;
const mounted = (name: string) => new URL(`api/${name}/`, page).href;
/** The status `path` answers with to a browser that reached this machine under the name `host`. */
const under = (host: string, path: string) => new Promise<number>((resolve, reject) => {
  request(new URL(path, page), { headers: { Host: host } }, answer => { answer.resume(); resolve(answer.statusCode!); })
    .on('error', reject).end();
});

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

  it('answers only under a name that is this machine\'s own', async () => {
    for (const path of ['', 'health', 'config.json', 'api/solvers/gridkit/', 'api/library/index.json'])
      expect(await under('other.test', path), path).toBe(421);
    expect(await under('localhost.other.test:8080', 'api/solvers/gridkit/')).toBe(421);
    for (const host of ['localhost', 'gridkit.localhost:8080', '127.0.0.1:8080', '[::1]:8080'])
      expect(await under(host, 'api/solvers/gridkit/'), host).toBe(200);
  });

  it('serves the bundled examples through the configured read-only library', async () => {
    const config = await (await fetch(new URL('config.json', page))).json();
    const base = new URL(config.library, page);
    const library = createLibrary(base);
    const { cases } = await library.list();
    const example = cases.find(entry => entry.path === 'cases/IEEE39/IEEE39.case.msgpack')!;
    expect(portableFile(await library.read(example.path)).size).toBe(example.size);
    const url = new URL(example.path, base);
    const file = await fetch(url);
    expect(file.headers.get('content-type')).toBe('application/msgpack');
    expect(file.headers.get('cache-control')).toBe('no-cache');
    expect((await fetch(url, { headers: { 'If-None-Match': file.headers.get('etag')! } })).status).toBe(304);
    const write = await fetch(url, { method: 'PUT', body: '{}' });
    expect(write.status).toBe(405);
    for (const path of ['library.yml', 'README.md', 'missing.case.msgpack', 'cases/IEEE39/IEEE39.case.json'])
      expect((await fetch(new URL(path, base))).status).toBe(404);
    expect((await fetch(new URL('index.json', base), { headers: { Origin: 'https://foreign.test' } })).status).toBe(403);
  });
});
