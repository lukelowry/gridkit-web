import { beforeEach, expect, it, vi } from 'vitest';
import { RunResults } from './client.js';

class WorkerStub {
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() { workers.push(this); }
}
let workers: WorkerStub[];
const resultsWorker = () => new WorkerStub() as unknown as Worker;
beforeEach(() => { workers = []; });

it('closes a results port that arrives after its run was closed', async () => {
  let resolve!: (port: MessagePort) => void;
  const pending = new Promise<MessagePort>(done => { resolve = done; });
  const results = new RunResults(resultsWorker, pending, 1, { baseHz: 60, events: [], angles: [] });
  results.close();
  const { port1, port2 } = new MessageChannel(), close = vi.spyOn(port1, 'close');
  try {
    resolve(port1);
    await Promise.resolve();
    expect(close).toHaveBeenCalledOnce();
    expect(workers[0]!.postMessage).toHaveBeenCalledExactlyOnceWith({ ask: 0, question: { kind: 'close' } });
  } finally { port1.close(); port2.close(); }
});

it('starts one worker on demand and transfers the result port once', async () => {
  const { port1, port2 } = new MessageChannel();
  const results = new RunResults(resultsWorker, Promise.resolve(port1), 1, { baseHz: 60, events: [], angles: [] });
  try {
    await Promise.resolve();
    expect(workers).toHaveLength(1);
    expect(workers[0]!.terminate).not.toHaveBeenCalled();
    const [{ ask, question }, options] = workers[0]!.postMessage.mock.calls[0]!;
    expect(question.kind).toBe('open');
    expect(question.port).toBe(port1);
    expect(options.transfer[0]).toBe(port1);
    workers[0]!.onmessage?.({ data: { answer: ask, value: null } } as MessageEvent);
    results.close();
  } finally { port1.close(); port2.close(); }
});
