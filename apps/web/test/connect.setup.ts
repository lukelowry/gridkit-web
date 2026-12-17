import { afterAll, vi } from 'vitest';
import { solverLink } from '../src/solver-link.js';

// Node has no browser cookie jar. Scope this one cookie to the linked solver.
const site = new URL(process.env.GRIDKIT_SMOKE_ORIGIN!);
const root = solverLink(site);
if (!root || !['127.0.0.1', 'localhost', '[::1]'].includes(site.hostname)) {
  throw new Error('Use the link printed by gconnect for the local relay.');
}
const request = fetch;
let cookie = '';
vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
  if (!String(input).startsWith(root.href)) return request(input, init);
  const headers = new Headers(init?.headers);
  headers.set('Origin', site.origin);
  if (cookie) headers.set('Cookie', cookie);
  const response = await request(input, { ...init, headers });
  const issued = response.headers.get('Set-Cookie');
  if (issued) cookie = issued.split(';')[0]!;
  return response;
});
afterAll(() => vi.unstubAllGlobals());
process.env.GRIDKIT_SMOKE_SOLVER = root.href;
