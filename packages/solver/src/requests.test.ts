import { afterEach, expect, it, vi } from 'vitest';
import { answerRequests, Requests, tell } from './requests.js';

type Question = { kind: 'double'; value: number } | { kind: 'wait' } | { kind: 'fail' } | { kind: 'bytes' } | { kind: 'last' };
const ports: MessagePort[] = [];
function pair(handle: Parameters<typeof answerRequests<Question>>[1], failed = vi.fn()) {
  const { port1, port2 } = new MessageChannel();
  ports.push(port1, port2);
  answerRequests<Question>(port2, handle);
  return { requests: new Requests<Question>(port1, failed), asked: port1, answering: port2, failed };
}
afterEach(() => { for (const port of ports.splice(0)) port.close(); });
const closed = () => new DOMException('Closed.', 'AbortError');

it('answers each question once, whatever order the answers come in', async () => {
  let release!: () => void;
  const { requests } = pair(async question => {
    if (question.kind === 'wait') { await new Promise<void>(resolve => { release = resolve; }); return 'waited'; }
    return question.kind === 'double' ? question.value * 2 : null;
  });
  const waited = requests.ask<string>({ kind: 'wait' });
  await expect(requests.ask<number>({ kind: 'double', value: 4 })).resolves.toBe(8);
  release();
  await expect(waited).resolves.toBe('waited');
});

it('tells an error by its name, message and plain fields, and keeps an abort one', async () => {
  const { requests } = pair(question => {
    if (question.kind === 'fail')
      throw Object.assign(new RangeError('Out of range.'), { code: 'range', steps: [1, 'a'], held: new AbortController() });
    throw new DOMException('State changed.', 'AbortError');
  });
  const failure = await requests.ask({ kind: 'fail' }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).toMatchObject({ name: 'RangeError', message: 'Out of range.', code: 'range', steps: [1, 'a'] });
  expect(failure).not.toHaveProperty('held');
  await expect(requests.ask({ kind: 'wait' })).rejects.toBeInstanceOf(DOMException);
  expect(tell('plain')).toEqual({ name: 'Error', message: 'plain' });
});

it('tells the answerer a question was given up, which then answers nobody', async () => {
  const signals: AbortSignal[] = [], posted = vi.fn();
  const { requests, answering } = pair((_question, signal) => new Promise(resolve => {
    signals.push(signal);
    signal.addEventListener('abort', () => resolve('late'));
  }));
  const post = answering.postMessage.bind(answering);
  answering.postMessage = (...args: unknown[]) => { posted(args[0]); (post as (...args: unknown[]) => void)(...args); };
  const abort = new AbortController();
  const given = requests.ask({ kind: 'wait' }, abort.signal);
  await vi.waitFor(() => expect(signals).toHaveLength(1));
  abort.abort(new Error('Scrolled away.'));
  await expect(given).rejects.toThrow('Scrolled away.');
  await vi.waitFor(() => expect(signals[0]!.aborted).toBe(true));
  await new Promise(resolve => setTimeout(resolve));
  expect(posted).not.toHaveBeenCalled();
  await expect(requests.ask({ kind: 'wait' }, abort.signal)).rejects.toThrow('Scrolled away.');
  expect(signals).toHaveLength(1);
});

it('moves what a question carries and what its answer gives up', async () => {
  const { requests } = pair((_question, _signal, moved) => {
    const bytes = Uint8Array.of(1, 2, 3);
    moved.push(bytes.buffer);
    return bytes;
  });
  const sent = new ArrayBuffer(8);
  expect([...await requests.ask<Uint8Array>({ kind: 'bytes' }, undefined, [sent])]).toEqual([1, 2, 3]);
  expect(sent.byteLength).toBe(0);
});

it('ends every open question when closed, takes no more, and leaves the answerer its last', async () => {
  const last = vi.fn();
  const { requests, asked } = pair(question => question.kind === 'last' ? last() : new Promise(() => {}));
  const end = vi.spyOn(asked, 'close');
  const open = requests.ask({ kind: 'wait' });
  const error = closed();
  requests.close(error, { kind: 'last' });
  await expect(open).rejects.toBe(error);
  await expect(requests.ask({ kind: 'wait' })).rejects.toBe(error);
  expect(requests.closed).toBe(error);
  await vi.waitFor(() => expect(last).toHaveBeenCalledOnce());
  expect(end).toHaveBeenCalledOnce();

  const other = pair(() => new Promise(() => {}));
  const ended = vi.spyOn(other.asked, 'close');
  other.requests.close(closed());
  expect(ended).toHaveBeenCalledOnce();
});

it('passes on what is not an answer, and reports an answerer that can no longer be heard', async () => {
  const { port1, port2 } = new MessageChannel(), heard = vi.fn(), failed = vi.fn();
  ports.push(port1, port2);
  new Requests<Question>(port1, failed, undefined, heard);
  port2.postMessage({ kind: 'status', rows: 3 });
  await vi.waitFor(() => expect(heard).toHaveBeenCalledExactlyOnceWith({ kind: 'status', rows: 3 }));
  port1.onmessageerror!(new MessageEvent('messageerror'));
  expect(failed).toHaveBeenCalledExactlyOnceWith('The worker sent an unreadable reply.');
});
