import { afterEach, expect, it, vi } from 'vitest';
import { connect, expose, transfer, type Hearing } from './index.js';

const ports: MessagePort[] = [];
afterEach(() => { for (const port of ports.splice(0)) port.close(); });
function pair<T extends object, Event = never>(api: T, hearing?: Hearing<Event>) {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  return { send: expose<Event>(port1, api), ...connect<T, Event>(port2, hearing) };
}

it('answers each call once, whatever order the answers come in', async () => {
  const held = new Map<number, (value: number) => void>();
  const { api } = pair({ later: (n: number) => new Promise<number>(resolve => held.set(n, resolve)) });
  const calls = [api.later(1), api.later(2)];
  await vi.waitFor(() => expect(held.size).toBe(2));
  held.get(2)!(20); held.get(1)!(10);
  expect(await Promise.all(calls)).toEqual([10, 20]);
});

it('tells an error by its name, message and code, and keeps an abort one', async () => {
  const { api } = pair({
    refuse() { throw Object.assign(new TypeError('No.'), { code: 'invalid', held: () => {} }); },
    abort() { throw new DOMException('Gone.', 'AbortError'); },
  });
  await expect(api.refuse()).rejects.toMatchObject({ name: 'TypeError', message: 'No.', code: 'invalid' });
  await expect(api.abort()).rejects.toMatchObject({ name: 'AbortError', message: 'Gone.' });
});

it('aborts a call on the other side, which then answers nobody', async () => {
  const aborted = vi.fn(), leave = new AbortController();
  const { api } = pair({ hold: (_: string, signal: AbortSignal) => new Promise((_, reject) => signal.addEventListener('abort', () => { aborted(); reject(signal.reason); })) });
  const call = api.hold('x', leave.signal);
  await new Promise(resolve => setTimeout(resolve));
  leave.abort(new Error('Left.'));
  await expect(call).rejects.toThrow('Left.');
  await vi.waitFor(() => expect(aborted).toHaveBeenCalledOnce());
  await expect(api.hold('y', leave.signal)).rejects.toThrow('Left.');
});

it('moves what a call, an answer and an event give up, in the order they are said', async () => {
  const heard: unknown[] = [];
  const { api, send } = pair({ double(values: Float64Array) {
    const out = values.map(value => value * 2), sent = Float64Array.of(1);
    send(transfer(sent, [sent.buffer]));
    expect(sent).toHaveLength(0);
    return transfer(out, [out.buffer]);
  } }, { heard: (event: Float64Array) => heard.push([...event]) });
  const given = Float64Array.of(1, 2), answer = api.double(transfer(given, [given.buffer]));
  expect(given).toHaveLength(0);
  expect([...await answer]).toEqual([2, 4]);
  expect(heard).toEqual([[1]]);
});

it('ends every call when closed, and says once that a worker stopped', async () => {
  const { api, close } = pair({ never: () => new Promise(() => {}) }), open = api.never();
  close();
  await expect(open).rejects.toMatchObject({ name: 'AbortError' });
  await expect(api.never()).rejects.toMatchObject({ name: 'AbortError' });
  const worker = { postMessage() {}, terminate: vi.fn(), onmessage: null, onmessageerror: null, onerror: null as ((event: unknown) => void) | null };
  const failed = vi.fn(), broken = connect<{ ask(): void }>(worker as unknown as Worker, { failed }), asked = broken.api.ask();
  worker.onerror!({ message: 'Out of memory.', preventDefault() {} });
  worker.onerror!({ message: 'Again.', preventDefault() {} });
  await expect(asked).rejects.toThrow('Out of memory.');
  expect(failed).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: 'Out of memory.' }));
  expect(worker.terminate).toHaveBeenCalledOnce();
});
