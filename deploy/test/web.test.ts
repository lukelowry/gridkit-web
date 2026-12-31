import { request } from 'node:http';
import { extname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { headers } from '../../app/build/headers.ts';
import { contentTypes } from '../content-types.ts';

/** The running container, as its Caddyfile serves the UI and GridKit: `pnpm smoke`. */
const page = new URL('http://127.0.0.1:8080/');
/** The status `path` answers with to a browser that reached this machine under the name `host`. */
const under = (host: string, path: string) => new Promise<number>((resolve, reject) => {
  request(new URL(path, page), { headers: { Host: host } }, answer => { answer.resume(); resolve(answer.statusCode!); })
    .on('error', reject).end();
});

/** Every asset the UI names, from its page on, as the site answers for it. */
async function assets() {
  const found = new Map<string, Response>();
  async function follow(text: string): Promise<void> {
    const names = new Set([...text.matchAll(/(?:assets\/|\.\/|URL\([`'"])([\w.-]+-[\w-]{8}\.\w+)/g)].map(([, name]) => name!));
    await Promise.all([...names].filter(name => !found.has(name)).map(async name => {
      found.set(name, Response.error());
      const answer = await fetch(new URL('assets/' + name, page));
      found.set(name, answer);
      if (answer.ok && name.endsWith('.js')) await follow(await answer.text());
      else await answer.body?.cancel();
    }));
  }
  await follow(await (await fetch(page)).text());
  return found;
}

describe('the container', () => {
  it('serves the UI with its browser policy', async () => {
    const answer = await fetch(page);
    expect(answer.status).toBe(200);
    for (const [name, value] of Object.entries(headers)) expect(answer.headers.get(name)).toBe(value);
    for (const missing of ['assets/missing.js', 'api/missing/']) expect((await fetch(new URL(missing, page))).status, missing).toBe(404);
    expect((await fetch(new URL('licenses/SuiteSparse/LICENSE.txt', page))).status).toBe(200);
  });

  it('serves the assets the UI names, the map and GridKit among them', async () => {
    const found = await assets(), names = [...found.keys()];
    for (const file of [/^natural-earth-50m-.+\.pmtiles$/, /^DynamicSimulation-.+\.mjs$/, /^DynamicSimulation-.+\.wasm$/, /^component-manifest-.+\.json$/])
      expect(names.filter(name => file.test(name)), String(file)).toHaveLength(1);
    for (const [name, answer] of found) {
      expect(answer.status, name).toBe(200);
      expect(answer.headers.get('cache-control'), name).toContain('immutable');
      expect(answer.headers.get('content-type')?.split(';')[0], name).toMatch(contentTypes[extname(name)] ?? /./);
    }
  });

  it('answers only under a name that is this machine\'s own', async () => {
    for (const path of ['', 'health', 'config.json']) expect(await under('other.test', path), path).toBe(421);
    expect(await under('localhost.other.test:8080', '')).toBe(421);
    for (const host of ['localhost', 'gridkit.localhost:8080', '127.0.0.1:8080', '[::1]:8080']) expect(await under(host, ''), host).toBe(200);
  });
});
