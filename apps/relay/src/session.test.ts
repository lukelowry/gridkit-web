import type { DurableObjectState } from '@cloudflare/workers-types';
import { afterEach, expect, it, vi } from 'vitest';
import { Session } from './worker.ts';

const root = 'https://app.gridkit.us/api/connect/c0cf6b090ebd41059a9988d286efd7a2/';
const key = 'Bearer ' + 'd'.repeat(64);
const request = (path: string, method = 'POST', headers = {}) => new Request(root + path, { method, headers });
const attach = (authorization = key) => request('host', 'GET', { authorization, Upgrade: 'websocket' });

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

async function connected() {
  const host = Object.assign(new EventTarget(), { readyState: 1, accept() {}, send: vi.fn(), close: vi.fn() });
  vi.stubGlobal('WebSocketPair', class { 0 = {}; 1 = host; });
  // Node's Response excludes the WebSocket upgrade response supplied by workerd.
  const Native = Response;
  vi.stubGlobal('Response', class extends Native {
    constructor(body: BodyInit | null, init?: ResponseInit) {
      super(body, init?.status === 101 ? { status: 200 } : init);
    }
  });
  const storage = { get: vi.fn(), put: vi.fn(), setAlarm: vi.fn(), deleteAll: vi.fn() };
  let ready: Promise<void> | undefined;
  const session = new Session({ storage, waitUntil: vi.fn(), blockConcurrencyWhile: (task: () => Promise<void>) => { ready = task(); } } as unknown as DurableObjectState);
  await ready;
  const send = (path: string, method = 'POST', headers = {}) => session.fetch(request(path, method, headers));
  const message = (data: object) => host.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(data) }));
  await session.fetch(attach());
  return { session, host, message, send, storage };
}

const origin = { Origin: new URL(root).origin };
/** The browser the relay answered with `initial`: its cookie, and the code its page shows and returns. */
const shown = (initial: Response) => ({
  ...origin, Cookie: initial.headers.get('Set-Cookie')!.split(';')[0]!, 'Solver-Approval': initial.headers.get('Solver-Approval')!,
});

it('binds the browser only after the CLI accepts the normal manifest request', async () => {
  const { host, session, message, send, storage } = await connected();
  expect((await session.fetch(attach('Bearer ' + 'a'.repeat(64)))).status).toBe(409);
  expect((await send('', 'GET')).status).toBe(403);
  expect((await send('files/test.case.json', 'PUT', origin)).status).toBe(403);
  const initial = await send('', 'GET', origin);
  expect(initial.status).toBe(202);
  expect(initial.headers.get('Retry-After')).toBe('1');
  const cookie = initial.headers.get('Set-Cookie')!;
  expect(cookie).toContain('Path=' + new URL(root).pathname + '; HttpOnly; SameSite=Strict; Secure');
  const browser = shown(initial), code = browser['Solver-Approval'];
  expect(code).toMatch(/^[0-9]{6}$/);
  // The cookie alone asks nothing of the operator: its page has yet to show the code.
  const unshown = await send('', 'GET', { ...origin, Cookie: browser.Cookie });
  expect([unshown.status, unshown.headers.get('Solver-Approval'), unshown.headers.get('Set-Cookie')]).toEqual([202, code, null]);
  expect((await send('', 'GET', { ...browser, 'Solver-Approval': code === '000000' ? '000001' : '000000' })).status).toBe(202);
  expect(host.send).not.toHaveBeenCalled();
  const first = send('', 'GET', browser);
  expect(JSON.parse(host.send.mock.calls[0]![0])).toEqual({
    op: 'request', id: 1, path: '', method: 'GET', approval: code, manifest: '',
  });
  const other = { ...origin, Cookie: 'gridkit=' + crypto.randomUUID() };
  const theirs = (await send('', 'GET', other)).headers.get('Solver-Approval')!;
  expect((await send('', 'GET', { ...other, 'Solver-Approval': theirs })).status).toBe(409);
  expect((await send('files/test.case.json', 'PUT', browser)).status).toBe(403);
  message({ op: 'headers', id: 1, status: 200, manifest: 'a'.repeat(64) });
  message({ op: 'end', id: 1 });
  expect((await first).headers.get('Solver-Manifest')).toBe('a'.repeat(64));
  const sent = host.send.mock.calls.length;
  expect((await send('runs/not-a-uuid?from=0', 'GET', browser)).status).toBe(404);
  expect((await send('health', 'GET', browser)).status).toBe(404);
  expect(host.send.mock.calls).toHaveLength(sent);
  const unauthorized = await send('', 'GET', origin);
  expect(unauthorized.status).toBe(403);
  expect(await unauthorized.json()).toMatchObject({ code: 'session_ended' });
  expect((await send('host', 'DELETE', browser)).status).toBe(403);
  host.dispatchEvent(new Event('close'));
  expect((await send('', 'GET', browser)).status).toBe(502);
  await session.fetch(attach());
  // Losing the first response or reconnecting never requires another approval.
  const retry = send('', 'GET', browser);
  const [request] = host.send.mock.calls.slice(-2);
  expect(JSON.parse(request![0])).toEqual({ op: 'request', id: 1, path: '', method: 'GET', manifest: '' });
  message({ op: 'headers', id: 1, status: 200 });
  message({ op: 'end', id: 1 });
  expect((await retry).status).toBe(200);
  expect((await send('host', 'DELETE', { Authorization: key })).status).toBe(204);
  expect(storage.deleteAll).toHaveBeenCalledOnce();
  const revoked = await send('', 'GET', browser);
  expect(revoked.status).toBe(404);
  expect(await revoked.json()).toMatchObject({ code: 'session_ended' });
});

it('expires an abandoned session but keeps the original lifetime after reconnecting', async () => {
  vi.useFakeTimers();
  const { send, session, host, storage } = await connected();
  const expires = Date.now() + 8 * 3600000;
  host.dispatchEvent(new Event('close'));
  expect(storage.setAlarm).toHaveBeenLastCalledWith(Date.now() + 60_000);
  expect((await send('', 'GET', origin)).status).toBe(502);
  await session.fetch(attach());
  vi.advanceTimersByTime(60_000);
  await session.alarm();
  expect(storage.setAlarm).toHaveBeenLastCalledWith(expires);
  expect((await send('', 'GET', origin)).status).toBe(202);

  host.dispatchEvent(new Event('close'));
  vi.advanceTimersByTime(60_000);
  await session.alarm();
  expect(await (await send('', 'GET', origin)).json()).toMatchObject({ code: 'session_ended' });
});

it('leaves the host available after a declined open and revokes it at expiration', async () => {
  vi.useFakeTimers();
  const { send, session, host, message } = await connected();
  const initial = await send('', 'GET', origin);
  const pending = send('', 'GET', shown(initial));
  message({ op: 'headers', id: 1, status: 403 });
  message({ op: 'end', id: 1 });
  expect((await pending).status).toBe(403);
  expect((await send('', 'GET', origin)).status).toBe(202);
  vi.advanceTimersByTime(8 * 3600000);
  const expired = await send('', 'GET', origin);
  expect(expired.status).toBe(410);
  expect(await expired.json()).toMatchObject({ code: 'session_ended' });
  await session.alarm();
  expect(host.close).toHaveBeenCalledWith(4001, 'Session ended');
  expect((await send('', 'GET', origin)).status).toBe(404);
});

it('replaces a stale manifest request only for the same browser', async () => {
  const { send, host, message } = await connected();
  const initial = await send('', 'GET', origin);
  const browser = shown(initial);
  const abandoned = send('', 'GET', browser);
  const retry = send('', 'GET', browser);
  expect((await abandoned).status).toBe(502);
  expect(host.send).toHaveBeenCalledWith(JSON.stringify({ op: 'abort', id: 1 }));
  message({ op: 'headers', id: 1, status: 200 });
  message({ op: 'headers', id: 2, status: 200 });
  message({ op: 'end', id: 2 });
  expect((await retry).status).toBe(200);
});
