import { request } from 'node:http';
import { describe, expect, it } from 'vitest';
import { siteSettings } from '../../app/src/config.ts';
import { engineFiles } from '../../app/build/assets.ts';
import { headers } from '../../app/build/headers.ts';

/** The running container, as its Caddyfile serves the UI and GridKit: `pnpm smoke`. */
const page = new URL('/', process.env.GRIDKIT_SMOKE_ORIGIN);
/** The status `path` answers with to a browser that reached this machine under the name `host`. */
const under = (host: string, path: string) => new Promise<number>((resolve, reject) => {
  request(new URL(path, page), { headers: { Host: host } }, answer => { answer.resume(); resolve(answer.statusCode!); })
    .on('error', reject).end();
});

describe('the container', () => {
  it('serves the UI with its browser policy', async () => {
    const answer = await fetch(page);
    expect(answer.status).toBe(200);
    for (const [name, value] of Object.entries(headers)) expect(answer.headers.get(name)).toBe(value);
    for (const missing of ['assets/missing.js', 'api/missing/']) expect((await fetch(new URL(missing, page))).status, missing).toBe(404);
  });

  it('serves the GridKit its settings name', async () => {
    const { solver } = await siteSettings(new URL('config.json', page))();
    for (const [file, type] of Object.entries(engineFiles)) {
      const answer = await fetch(new URL(file, solver));
      expect(answer.status, file).toBe(200);
      expect(answer.headers.get('content-type')?.split(';')[0], file).toMatch(type);
    }
  });

  it('answers only under a name that is this machine\'s own', async () => {
    for (const path of ['', 'health', 'config.json']) expect(await under('other.test', path), path).toBe(421);
    expect(await under('localhost.other.test:8080', '')).toBe(421);
    for (const host of ['localhost', 'gridkit.localhost:8080', '127.0.0.1:8080', '[::1]:8080']) expect(await under(host, ''), host).toBe(200);
  });
});
