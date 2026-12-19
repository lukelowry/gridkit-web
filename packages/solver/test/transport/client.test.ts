import { expect, it, vi } from 'vitest';
import { testInfo } from '../models.js';
import { client } from '../../src/transport/client.js';
import type { RunUpdate } from '../../src/solver.js';
import { inThread, serve, type Backend } from '../../src/transport/server.js';

/** A solver whose backend starts a run as each test says, served to its page through a channel as a worker serves one. */
async function connected(start: Backend['start'], cancel = vi.fn(async () => {})) {
  const { port1, port2 } = new MessageChannel();
  serve(async () => ({ info: { ...testInfo, revision: 'test' }, start, cancel, close() {} }) as unknown as Backend, port2);
  return { solver: await client(port1, {}), cancel };
}
it('releases the in-process backend when its solver closes', async () => {
  const close = vi.fn();
  const port = inThread(async () => ({ info: { ...testInfo, revision: 'test' }, close }) as unknown as Backend);
  const solver = await client(port, {});
  solver.close();
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
});

async function last(updates: AsyncIterable<RunUpdate>) {
  let final: RunUpdate | undefined;
  for await (const update of updates) final = update;
  return final;
}

it('opens a file only when its solver asks for it, and fails a run that names one it was not given', async () => {
  const open = vi.fn(() => new Blob(['{}']));
  const { solver } = await connected(async (_run, _solver, file) => {
    expect(await (await file('a.case.msgpack')).text()).toBe('{}');
    await file('b.state.msgpack');
  });
  const run = solver.start({}, [{ name: 'a.case.msgpack', open }, { name: 'unasked.json', open: () => { throw new Error('Never asked for.'); } }]);
  await expect(run.accepted).rejects.toMatchObject({ code: 'missing' });
  await expect(last(run.updates())).rejects.toMatchObject({ code: 'missing', message: 'The run names a file it was not given: b.state.msgpack.' });
  expect(open).toHaveBeenCalledOnce();
  solver.close();
});

it('says why a file could not be made, as the failure of the run that names it', async () => {
  const { solver } = await connected(async (_run, _solver, file) => { await file('a.case.msgpack'); });
  const run = solver.start({}, [{ name: 'a.case.msgpack', open: () => { throw new Error('The case cannot be written.'); } }]);
  await expect(last(run.updates())).rejects.toMatchObject({ message: 'The case cannot be written.' });
  solver.close();
});

it('abandons a run still waiting on a file: nothing starts, and nothing is left to stop', async () => {
  let abandoned = false;
  const { solver, cancel } = await connected(async (_run, _solver, file, signal) => {
    signal.addEventListener('abort', () => { abandoned = true; });
    await file('a.case.msgpack');
  });
  const run = solver.start({}, [{ name: 'a.case.msgpack', open: () => new Promise<Blob>(() => {}) }]);
  await run.cancel();
  await expect(run.accepted).rejects.toMatchObject({ code: 'cancelled' });
  await expect(run.results()).rejects.toMatchObject({ code: 'cancelled' });
  expect(await last(run.updates())).toEqual({ state: 'cancelled', progress: null });
  expect(abandoned).toBe(true);
  expect(cancel).not.toHaveBeenCalled();
  solver.close();
});

it('stops a run its backend took just as it was abandoned', async () => {
  let taken!: () => void;
  const { solver, cancel } = await connected(() => new Promise<void>(resolve => { taken = resolve; }));
  const run = solver.start({}, []);
  await vi.waitFor(() => expect(taken).toBeDefined());
  const cancelled = run.cancel();
  taken();
  await cancelled;
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  solver.close();
});
