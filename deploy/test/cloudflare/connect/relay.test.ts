import type { WebSocket } from '@cloudflare/workers-types';
import { expect, it } from 'vitest';
import contract from '../../../../packages/solver/test/contract.json' with { type: 'json' };
import { match, operation, relay as limits } from 'solver/protocol';
import { resolve } from '../../../cloudflare/connect/http.ts';
import { Relay } from '../../../cloudflare/connect/relay.ts';

const root = 'https://app.gridkit.us/api/connect/c0cf6b090ebd41059a9988d286efd7a2/';
const run = 'runs/a0b264c0-f46b-4a95-848b-9819460d723a';

it('admits only the public solver operations before routing to a session', () => {
  const headers = { Origin: new URL(root).origin };
  for (const [method, target] of contract.paths) {
    const result = resolve(new Request(root + target, { method: method!, headers }));
    expect(result).toMatchObject({ operation: { method, target } });
  }
  for (const [method, target] of contract.denied) {
    const result = resolve(new Request(root + target, { method: method!, headers }));
    expect(result, target).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(404);
  }
});

function channel() {
  const messages: (string | Uint8Array)[] = [];
  const socket = { readyState: 1, send: (data: string | Uint8Array) => messages.push(data) };
  const relay = new Relay(socket as unknown as WebSocket);
  const control = (op: string, extra = {}) => relay.control({ op, id: 1, status: 0, manifest: '', ...extra });
  return { relay, control, messages };
}

it('streams binary pages without forwarding browser credentials or arbitrary headers', async () => {
  const { relay, control, messages } = channel();
  const path = run + '?from=12';
  const reply = relay.forward(new Request(root + path, { headers: { Cookie: 'gridkit=private', Authorization: 'private' } }), match('GET', path)!);
  expect(JSON.parse(String(messages[0]))).toEqual({ op: 'request', method: 'GET', path, id: 1, manifest: '' });
  control('headers', { status: 200, manifest: 'a'.repeat(64), 'Set-Cookie': 'bad' });
  const response = await reply;
  expect(response.headers.get('Solver-Manifest')).toBe('a'.repeat(64));
  expect(response.headers.has('Set-Cookie')).toBe(false);
  expect(response.headers.get('Content-Type')).toBe('application/octet-stream');
  const reader = response.body!.getReader();
  relay.receive(Uint8Array.of(0, 0, 0, 1, 0, 255, 7).buffer);
  expect(JSON.parse(String(messages[1]))).toEqual({ op: 'end', id: 1 });
  expect(messages).toHaveLength(2);
  expect((await reader.read()).value).toEqual(Uint8Array.of(0, 255, 7));
  await expect.poll(() => messages.length).toBe(3);
  expect(JSON.parse(String(messages[2]))).toEqual({ op: 'credit', id: 1 });
  control('end');
  expect((await reader.read()).done).toBe(true);
});

it('bounds uploads until the host consumes data and releases the reader on cancellation', async () => {
  const { relay, messages, control } = channel(), abort = new AbortController();
  const path = 'files/a.case.json', body = new Uint8Array((limits.window + 4) * limits.frameBytes);
  const response = relay.forward(new Request(root + path, { method: 'PUT', body, signal: abort.signal }), match('PUT', path)!);
  await expect.poll(() => messages.length).toBe(limits.window + 1);
  expect(messages[1]).toHaveLength(limits.frameBytes + 4);
  control('credit');
  await expect.poll(() => messages.length).toBe(limits.window + 2);
  abort.abort();
  expect((await response).status).toBe(502);
  expect(JSON.parse(String(messages.at(-1)))).toEqual({ op: 'abort', id: 1 });
});

it.each([
  ['', 200, 'application/json'], [run + '/log', 200, 'text/plain'], [run + '?from=0', 200, 'application/octet-stream'],
  [run + '/log', 404, 'application/json'], [run + '?from=0', 410, 'application/json'],
] as const)('returns the declared media for %s with status %i', async (path, status, media) => {
  const { relay, control } = channel();
  const reply = relay.forward(new Request(root + path), match('GET', path)!);
  control('headers', { status });
  control('end');
  expect((await reply).headers.get('Content-Type')).toBe(media);
});

it('releases a blocked read when the host disappears', async () => {
  const { relay, control } = channel();
  const pending = relay.forward(new Request(root), operation('manifest'));
  const reading = relay.forward(new Request(root), operation('manifest'));
  control('headers', { status: 200 });
  const body = (await pending).arrayBuffer();
  relay.close();
  expect((await reading).status).toBe(502);
  await expect(body).rejects.toThrow('interrupted');
});
