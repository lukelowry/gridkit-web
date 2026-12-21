import { expect, it, onTestFinished, vi } from 'vitest';
import { selectedCases, selectedFiles, type Catalog, type Library } from 'library';
import { testSolver } from '../../solver/test/solver.js';
import { Workspace } from './workspace.svelte.js';
import { caseWorker, smallCase } from '../test/cases.js';
import { testHost } from '../test/host.js';
import { flushSync } from 'svelte';
import { compiledFile } from '../../formats/test/compile.js';
import fixture from '../../formats/test/small.case.json';
import { classTarget, mappingTarget, signalTargets, tutorialCase, type TutorialId } from './tutorial.svelte.js';
import { targetKey } from 'formats';

function workspace(library: Library | null = null, host = testHost()) {
  const worker = vi.fn(caseWorker), focus = vi.fn();
  const open = async () => ({ ...testSolver, start() { throw new Error('Unexpected run'); }, close() {} });
  const app = new Workspace({
    caseWorker: worker, library: async () => library, solver: open,
  }, { ...host, focus });
  onTestFinished(() => app.dispose());
  return { app, worker, focus };
}

/** A library holding the tutorials' case. */
function tutorialLibrary(): Library {
  const files = [compiledFile(`${tutorialCase}.case.msgpack`, fixture)];
  return { ...selectedFiles(files), list: async () => ({ cases: selectedCases(files), favorites: [], collections: [] }) };
}
/** Takes the tutorial `id` from its start to its end, passing each step as its control would. */
function complete(app: Workspace, id: TutorialId) {
  app.tutorials.start(id); flushSync();
  for (let current = app.tutorials.current; current; current = app.tutorials.current) { app.tutorials.pass(current.step.target); flushSync(); }
}

it('opens once, keeps the case until explicitly closed and retains solver connections', async () => {
  const { app, worker, focus } = workspace();
  const source = { kind: 'files', files: [smallCase()] } as const;
  const first = app.openCase(source);
  expect(app.opening).toBe(true);
  expect(app.session).toBeNull();
  expect(await app.openCase(source)).toBe(false);
  expect(await first).toBe(true);
  const session = app.session!;
  const close = vi.spyOn(session.simulation, 'close'), stop = vi.spyOn(session.case, 'close');
  const solver = app.solver.value;
  session.study.setField('tmax', 15);
  app.query = 'bus';
  const other = new File(['{}'], 'other.solver.json'), read = vi.spyOn(other, 'text');
  expect(await app.openCase({ kind: 'files', files: [other] })).toBe(false);
  expect(read).not.toHaveBeenCalled();
  expect(worker).toHaveBeenCalledOnce();
  expect(app.session).toBe(session);
  expect(session.study.value.tmax).toBe(15);
  expect(close).not.toHaveBeenCalled();

  app.closeCase();
  app.closeCase();
  expect(close).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledOnce();
  expect(app.session).toBeNull();
  expect(focus).toHaveBeenLastCalledWith('welcome');
  expect(await app.openCase(source)).toBe(true);
  expect(app.session).not.toBe(session);
  expect(app.session!.study.value.tmax).toBe(10);
  expect(app.solver.value).toBe(solver);
  expect(app.query).toBe('');
});

it('returns to the landing page after a failed open and allows retry', async () => {
  const { app } = workspace();
  expect(await app.openCase({ kind: 'files', files: [new File(['{'], 'bad.case.json')] })).toBe(false);
  expect(app.opening).toBe(false);
  expect(app.session).toBeNull();
  expect(app.notices.list.some(item => item.key === 'open')).toBe(true);
  expect(await app.openCase({ kind: 'files', files: [smallCase()] })).toBe(true);
  expect(app.notices.list.some(item => item.key === 'open')).toBe(false);
});

it.each(['cancel', 'dispose'])('discards a late library response after %s', async action => {
  const files = [smallCase()];
  const library = { ...selectedFiles(files), list: vi.fn() };
  const { app, worker } = workspace(library);
  await app.library.connect();
  const entry = selectedCases(files)[0]!;
  const request = new AbortController();
  let finish!: (file: File) => void;
  const read = vi.spyOn(library, 'read').mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const pending = app.openCase({ kind: 'library', entry }, { signal: request.signal });
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  if (action === 'cancel') request.abort();
  else app.dispose();
  finish(smallCase());
  expect(await pending).toBe(false);
  expect(app.session).toBeNull();
  expect(app.opening).toBe(false);
  expect(worker).not.toHaveBeenCalled();
  expect(app.notices.list.some(item => item.key === 'open')).toBe(false);
  expect(await app.openCase({ kind: 'files', files: [smallCase()] })).toBe(action === 'cancel');
});

it('passes each step as the workspace, the page or its button does, and keeps the tutorial finished in the browser', async () => {
  const host = testHost(), { app } = workspace(tutorialLibrary(), host);
  await app.library.connect();
  const current = () => app.tutorials.current, target = () => current()?.step.target;
  expect(current()).toBeNull();
  await app.startTutorial('fault');
  const { study } = app.session!;
  expect(current()).toMatchObject({ tutorial: { id: 'fault', title: 'Simulate a fault' }, at: 0,
    step: { target: 'fault', path: ['Dock', 'Events', 'Add bus fault'] }, button: undefined });
  app.changeView('model'); flushSync();
  expect(target()).toBe('fault');
  app.tutorials.pass('tilt'); flushSync();
  expect(target()).toBe('fault');
  study.update({ ...study.value, events: [{ type: 'out_of_service', time: 1, device: 'line' }] }); flushSync();
  expect(target()).toBe('fault');
  study.update({ ...study.value, events: [{ type: 'fault_on', time: 1, bus: 1, R: 0, X: 0.01 }] }); flushSync();
  expect(current()).toMatchObject({ step: { target: 'run' }, at: 1 });
  app.tutorials.pass('run'); flushSync();
  expect(current()).toMatchObject({ step: { target: 'voltages', path: ['Dock', 'Results', 'Plot signal', 'Bus', 'Vm'] }, button: undefined });
  app.tutorials.pass('voltages'); flushSync();
  expect(current()).toMatchObject({ step: { target: 'plot', path: ['Dock', 'Results', 'Vm'] }, button: 'Done' });
  expect(app.tutorials.finished).toBeNull();
  app.tutorials.pass('plot'); flushSync();
  expect(current()).toBeNull();
  expect(app.tutorials.finished).toMatchObject({ tutorial: { id: 'fault' }, next: { id: 'map' } });
  expect([...app.tutorials.completed]).toEqual(['fault']);
  expect(host.storage.getItem('gridkit.tutorials')).toBe('["fault"]');

  // Another starts on the case open, past what is done there already, and ends with the case.
  app.openTutorials();
  await app.startTutorial('map'); flushSync();
  expect(app.dialogs.showing('tutorials')).toBe(false);
  expect(app.tutorials.finished).toBeNull();
  expect(current()).toMatchObject({ tutorial: { id: 'map' }, step: { target: 'run' }, at: 1 });
  app.closeCase(); flushSync();
  expect(current()).toBeNull();
  expect([...workspace(null, host).app.tutorials.completed]).toEqual(['fault']);
});

it('offers the next tutorial not yet finished after the one finished, and none once all are', async () => {
  const { app } = workspace(null, testHost({ 'gridkit.tutorials': JSON.stringify(['fault', 'gone', 'map', 'signals', 'line']) }));
  expect([...app.tutorials.completed]).toEqual(['fault', 'map', 'signals', 'line']);
  await app.openCase({ kind: 'files', files: [smallCase()] });
  complete(app, 'line');
  expect(app.tutorials.finished).toMatchObject({ tutorial: { id: 'line' }, next: { id: 'bus' } });
  complete(app, 'bus');
  expect(app.tutorials.finished).toMatchObject({ tutorial: { id: 'bus' }, next: null });
  app.tutorials.stop();
  expect(app.tutorials.finished).toBeNull();
  expect(app.tutorials.completed.size).toBe(app.tutorials.list.length);
  expect(workspace(null, testHost({ 'gridkit.tutorials': '{' })).app.tutorials.completed.size).toBe(0);
});

it('names the controls of the mapping, signal and class steps', () => {
  expect(mappingTarget('buses/elevation')).toBe('elevation');
  expect(mappingTarget('buses/elevation', 'mon.Vm')).toBe('elevation');
  expect(mappingTarget('buses/elevation', 'mon.Va')).toBeUndefined();
  expect(mappingTarget('buses/color', 'mon.Va')).toBe('color');
  expect(mappingTarget('branches/color')).toBeUndefined();
  expect(signalTargets('Bus')).toEqual(['voltages', 'angles']);
  expect(signalTargets('Bus', 'Va')).toEqual(['angles']);
  expect(signalTargets('Bus', 'Vr')).toEqual([]);
  expect(signalTargets('Branch', 'Va')).toEqual([]);
  expect(classTarget(targetKey({ collection: 'devices', class: 'Branch' }))).toBe('classes');
  expect(classTarget(targetKey({ collection: 'buses', class: 'Bus' }))).toBeUndefined();
});

it('is opening while a tutorial reads the library, and says so where it lacks the tutorials\' case', async () => {
  const files = [smallCase()];
  let finish!: (catalog: Catalog) => void;
  const list = vi.fn(() => new Promise<Catalog>(resolve => { finish = resolve; }));
  const { app } = workspace({ ...selectedFiles(files), list });
  await app.library.connect();
  const started = app.startTutorial('fault');
  expect(app.opening).toBe(true);
  await app.startTutorial('fault');
  expect(list).toHaveBeenCalledOnce();
  finish({ cases: selectedCases(files), favorites: [], collections: [] });
  await started;
  expect(app.opening).toBe(false);
  expect(app.session).toBeNull();
  expect(app.notices.list.map(notice => notice.text)).toEqual([`${tutorialCase} is not in the library.`]);
});

it('opens State inside Model and keeps the selected row, filter and search across modes', async () => {
  const { app, focus } = workspace();
  await app.openCase({ kind: 'files', files: [smallCase()] });
  const bus = app.session!.document.rowAt('buses', 0).ref;
  app.showInView('state', bus);
  expect(app.view).toBe('model');
  expect(app.tableName).toBe('state');
  expect(focus).toHaveBeenLastCalledWith('model');
  const before = app.tableClass;
  app.query = 'North';
  app.showTable('model');
  expect(app.query).toBe('North');
  expect(app.selected).toEqual(bus);
  expect(app.tableClass).toBe(before);
  app.showTable('state');
  app.changeView('network');
  app.changeView('model');
  expect(app.tableName).toBe('state');
  app.showInView('model', bus);
  expect(app.tableName).toBe('model');
});
