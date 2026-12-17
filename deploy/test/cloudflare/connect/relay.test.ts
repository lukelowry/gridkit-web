import type { WebSocket } from '@cloudflare/workers-types';
import { expect, it } from 'vitest';
import contract from '../../../../packages/solver/test/contract.json' with { type: 'json' };
import { allowed } from '../../../cloudflare/connect/http.ts';
import { Relay } from '../../../cloudflare/connect/relay.ts';

const root = 'https://app.gridkit.us/api/connect/c0cf6b090ebd41059a9988d286efd7a2/';
const run = 'runs/a0b264c0-f46b-4a95-848b-9819460d723a';

it('allows only solver operations with their exact methods and parameters', () => {
  const accepts = ([method, uri]: string[]) => {
    const [path, search] = uri!.split(/(?=\?)/);
    return allowed(method!, path!, search ?? '');
  };
  for (const operation of contract.paths) expect(accepts(operation)).toBe(true);
  for (const operation of contract.denied) expect(accepts(operation)).toBe(false);
  for (const file of contract.files) expect(allowed('PUT', 'files/' + file, '')).toBe(true);
  for (const file of contract.badFiles) expect(allowed('PUT', 'files/' + file, '')).toBe(false);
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
  const reply = relay.forward(new Request(root + path, { headers: { Cookie: 'gridkit=private', Authorization: 'private' } }), path);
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
  const path = 'files/a.case.json', body = new Uint8Array((contract.window + 4) * contract.frameBytes);
  const response = relay.forward(new Request(root + path, { method: 'PUT', body, signal: abort.signal }), path);
  await expect.poll(() => messages.length).toBe(contract.window + 1);
  expect(messages[1]).toHaveLength(contract.frameBytes + 4);
  control('credit');
  await expect.poll(() => messages.length).toBe(contract.window + 2);
  abort.abort();
  expect((await response).status).toBe(502);
  expect(JSON.parse(String(messages.at(-1)))).toEqual({ op: 'abort', id: 1 });
});

it('releases a blocked read when the host disappears', async () => {
  const { relay, control } = channel();
  const pending = relay.forward(new Request(root), '');
  const reading = relay.forward(new Request(root), '');
  control('headers', { status: 200 });
  const body = (await pending).arrayBuffer();
  relay.close();
  expect((await reading).status).toBe(502);
  await expect(body).rejects.toThrow('interrupted');
});
