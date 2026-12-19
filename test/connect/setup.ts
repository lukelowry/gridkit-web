import { afterAll, vi } from 'vitest';

// Node has no browser cookie jar. Scope this one cookie to the local solver.
const root = new URL(process.env.GRIDKIT_SMOKE_SOLVER!);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(root.hostname) ||
    !/^https?:$/.test(root.protocol) || !/^\/api\/connect\/[a-f0-9]{32}\/$/.test(root.pathname) ||
    root.href !== root.origin + root.pathname) {
  throw new Error('Use the solver URL printed by gconnect for the local relay.');
}
const request = fetch;
let cookie = '';
vi.stubGlobal('fetch', async (input: URL | string, init?: RequestInit) => {
  if (!String(input).startsWith(root.href)) return request(input, init);
  const headers = new Headers(init?.headers);
  headers.set('Origin', root.origin);
  if (cookie) headers.set('Cookie', cookie);
  const response = await request(input, { ...init, headers });
  const issued = response.headers.get('Set-Cookie');
  if (issued) cookie = issued.split(';')[0]!;
  return response;
});
afterAll(() => vi.unstubAllGlobals());
