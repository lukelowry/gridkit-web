import { smallCase } from 'case/test/case.ts';
import { pickedCases, pickedFile, type Library, type LibraryCase, type Reading } from 'library';
import { packedFile } from 'formats/test/files.ts';
import { flushSync } from 'svelte';
import { expect, it, vi } from 'vitest';
import type { Kept } from './kept.js';
import { testHost, testLibrary, testWorkspace } from '../test/workspace.js';

it('opens once, keeps the case until it is closed, and keeps its solver', async () => {
  const { app, worker, host } = testWorkspace(), source = { files: [smallCase()] };
  const first = app.openCase(source);
  expect(app.opening.busy).toBe(true);
  expect(app.session).toBeNull();
  expect(await app.openCase(source)).toBe(false);
  expect(await first).toBe(true);
  const session = app.session!, solver = app.solver.value;
  const stop = vi.spyOn(session.simulation, 'close'), close = vi.spyOn(session.opened, 'close');
  session.study.setField('tmax', 15);
  session.views.query = 'bus';
  const other = new File(['{}'], 'other.solver.json'), read = vi.spyOn(other, 'text');
  expect(await app.openCase({ files: [other] })).toBe(false);
  expect(read).not.toHaveBeenCalled();
  expect(worker).toHaveBeenCalledOnce();
  expect(app.session).toBe(session);
  expect(session.study.value.tmax).toBe(15);

  app.closeCase();
  app.closeCase();
  expect(stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  expect(app.session).toBeNull();
  expect(host.focus).toHaveBeenLastCalledWith('welcome');
  expect(await app.openCase(source)).toBe(true);
  expect(app.session).not.toBe(session);
  expect(app.session!.study.value.tmax).toBe(10);
  expect(app.session!.views.query).toBe('');
  expect(app.solver.value).toBe(solver);
});

it('returns to the landing page after a failed open and allows retry', async () => {
  const { app } = testWorkspace(), failed = () => app.notices.list.some(({ key }) => key === 'open');
  expect(await app.openCase({ files: [new File(['{'], 'bad.case.json')] })).toBe(false);
  expect(app.opening.busy).toBe(false);
  expect(app.session).toBeNull();
  expect(failed()).toBe(true);
  expect(await app.openCase({ files: [smallCase()] })).toBe(true);
  expect(failed()).toBe(false);
});

it('says when the case can no longer be read, and opens it again with its solver file as it is', async () => {
  const { app, worker } = testWorkspace();
  await app.openCase({ files: [smallCase()] });
  const first = app.session!;
  first.study.setField('tmax', 15);
  (worker.mock.results[0]!.value as MessagePort).onmessageerror!(new MessageEvent('messageerror'));
  flushSync();
  const notice = app.notices.list.find(({ action }) => action?.label === 'Reopen case')!;
  expect(notice.text).toBe('The case stopped responding.');
  notice.action!.run();
  await vi.waitFor(() => expect(app.session).toBeTruthy());
  expect(app.session).not.toBe(first);
  expect(app.session!.study.value.tmax).toBe(15);
  expect(app.session!.file).toBe(first.file);
  expect(app.session!.opened.stopped).toBe(false);
  flushSync();
  expect(app.notices.list).toEqual([]);
});

/** The page loaded again in the tab of `host`, once its case is open. */
async function reloaded(host: ReturnType<typeof testHost>, library: Library | null = null) {
  const { app } = testWorkspace({ host: testHost({}, host.history.state), library });
  return { app, opened: await app.reopened };
}
const stateOf = (name: string) => packedFile(name, { header: {}, buses: { 1: { Vr: 1 } } });

it('opens the case again after a reload, with its files, solver file and mappings, until it is closed', async () => {
  const { app, host } = testWorkspace();
  await app.openCase({ files: [smallCase(), stateOf('example.state.msgpack')] });
  const { inputs, network, study } = app.session!, radius = () => network.groups[0]!.rows.find(({ key }) => key === 'buses/radius')!;
  await inputs.state.read();
  inputs.offer([stateOf('other.state.msgpack')], 'state');
  study.setField('tmax', 15);
  radius().choose('params.kv');
  const mapping = radius().mapping!;
  await vi.waitFor(() => expect(host.history.state).toMatchObject({ study: { tmax: 15 }, mappings: { buses: { radius: mapping } } }));

  const { app: next, opened } = await reloaded(host), session = next.session!;
  expect(opened).toBe(true);
  expect(session.study.value).toEqual(study.value);
  expect(session.network.mappings).toEqual(network.mappings);
  expect(await session.file.arrayBuffer()).toEqual(await smallCase().arrayBuffer());
  expect(session.inputs.state.files.map(({ name }) => name)).toEqual(['example.state.msgpack', 'other.state.msgpack']);
  await session.inputs.state.read();
  expect([session.inputs.state.file!.name, session.inputs.state.error]).toEqual(['other.state.msgpack', '']);

  app.closeCase(); flushSync();
  expect(host.history.state).toBeNull();
  expect((await reloaded(host)).app.session).toBeNull();
});

it('reads an input of a library case that was not read before the reload from the library', async () => {
  const [picked] = pickedCases([smallCase()]), open = vi.fn(async () => stateOf('example.state.msgpack')), reference = 'states/example.state.msgpack';
  const state = { ...pickedFile(stateOf('example.state.msgpack')), reference, is: (name: string) => name === reference, open, file: undefined };
  const entry: LibraryCase = { ...picked!, folder: 'IEEE/', inputs: { state: [state], partition: [] } }, library = testLibrary(entry);
  const { app, host } = testWorkspace({ library });
  await app.openCase({ entry });
  await vi.waitFor(() => expect(host.history.state).toBeTruthy());
  const { app: next } = await reloaded(host, library), { inputs } = next.session!;
  expect(open).not.toHaveBeenCalled();
  await inputs.state.read();
  expect(open).toHaveBeenCalledOnce();
  expect([inputs.state.error, !!inputs.state.value]).toEqual(['', true]);
  const { app: alone } = await reloaded(host);
  await alone.session!.inputs.state.read();
  expect(alone.session!.inputs.state.error).toBe('Library unavailable.');
});

it('opens a case another version of the page kept without the mappings and plot it does not know, and says so of one it cannot read', async () => {
  const { app } = testWorkspace();
  await app.openCase({ files: [smallCase()] });
  const kept: Kept = app.session!.kept, mappings = { buses: { radius: { kind: 'gone' } } };
  const { app: next } = await reloaded(testHost({}, { ...kept, mappings, plot: { y: 3 } }));
  expect([next.session!.network.mappings, next.session!.monitor.keys, next.notices.list]).toEqual([{}, kept.plot, []]);
  const { app: other, opened } = await reloaded(testHost({}, { ...kept, case: null }));
  expect([opened, other.session, other.opening.busy]).toEqual([false, null, false]);
  expect(other.notices.list).toMatchObject([{ key: 'open', text: 'The last case could not be opened again.' }]);
});

/** A listed case whose reads the test finishes. */
function slowCase(name = 'example') {
  const finish: ((file?: File) => void)[] = [];
  const open = vi.fn(({ signal, progress }: Reading = {}) => new Promise<File>((resolve, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason as Error));
    finish.push(file => { if (file) { progress?.(file.size); resolve(file); } else reject(new Error('Library unavailable.')); });
  }));
  const entry: LibraryCase = { ...pickedCases([smallCase()])[0]!, name: name + '.case.msgpack', stem: name, open };
  return { entry, open, finish };
}

it.each(['cancel', 'dispose'])('discards a late library response after %s', async action => {
  const { entry, open, finish } = slowCase(), { app, worker } = testWorkspace({ library: testLibrary(entry) }), request = new AbortController();
  const pending = app.openCase({ entry }, request.signal);
  await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
  if (action === 'cancel') request.abort(); else app.dispose();
  finish[0]!(smallCase());
  expect(await pending).toBe(false);
  expect(app.session).toBeNull();
  expect(app.opening.busy).toBe(false);
  expect(worker).not.toHaveBeenCalled();
  expect(app.notices.list).toEqual([]);
  expect(await app.openCase({ files: [smallCase()] })).toBe(action === 'cancel');
});

it('reads a case once, before its state is chosen, and opens it from there', async () => {
  const { entry, open, finish } = slowCase(), { app, worker } = testWorkspace(), file = smallCase(), total = entry.size;
  app.opening.read(entry);
  app.opening.read(entry);
  expect([app.opening.busy, app.opening.arrived]).toEqual([false, { received: 0, total }]);
  finish[0]!(file);
  await vi.waitFor(() => expect(worker).toHaveBeenCalledOnce());
  expect([app.session, app.opening.arrived]).toEqual([null, { received: file.size, total }]);
  expect(await app.openCase({ entry, state: null })).toBe(true);
  expect(app.opening.arrived).toBeNull();
  expect(open).toHaveBeenCalledOnce();
  expect(worker).toHaveBeenCalledOnce();
  // What it opened with stays open once the library is gone.
  app.opening.release();
  await expect(app.session!.opened.examples({ collection: 'buses' }, 'name', null)).resolves.toHaveLength(2);
});

it('drops a case read ahead for another, and one let go, and reads it again when opened', async () => {
  const one = slowCase(), other = slowCase('other'), { app, worker } = testWorkspace();
  app.opening.read(one.entry);
  app.opening.read(other.entry);
  const aborted = ({ open }: typeof one) => open.mock.calls.map(([reading]) => reading!.signal!.aborted);
  expect([aborted(one), aborted(other)]).toEqual([[true], [false]]);
  app.opening.release();
  expect(aborted(other)).toEqual([true]);
  expect(app.opening.arrived).toBeNull();
  const opened = app.openCase({ entry: one.entry });
  await vi.waitFor(() => expect(one.open).toHaveBeenCalledTimes(2));
  one.finish[1]!(smallCase());
  expect(await opened).toBe(true);
  expect(worker).toHaveBeenCalledOnce();
});

it('says nothing of a case read ahead that failed until it is opened, then reads it again', async () => {
  const { entry, open, finish } = slowCase(), { app } = testWorkspace();
  app.opening.read(entry);
  finish[0]!();
  await new Promise(resolve => setTimeout(resolve));
  expect(app.opening.arrived).toBeNull();
  expect(app.notices.list).toEqual([]);
  const again = app.openCase({ entry });
  await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  finish[1]!();
  expect(await again).toBe(false);
  expect(app.notices.list).toMatchObject([{ key: 'open', text: 'Library unavailable.' }]);
});
