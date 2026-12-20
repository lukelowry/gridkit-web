import { expect, it, onTestFinished, vi } from 'vitest';
import { selectedCases, selectedFiles, type Catalog, type Library } from 'library';
import { testSolver } from '../../solver/test/solver.js';
import { Workspace } from './workspace.svelte.js';
import { caseWorker, smallCase, testChoice } from '../test/cases.js';
import { testHost } from '../test/host.js';
import { flushSync } from 'svelte';
import { compiledFile } from '../../formats/test/compile.js';
import fixture from '../../formats/test/small.case.json';
import { mappingStep, tutorialCase } from './tutorial.svelte.js';

function workspace(library: Library | null = null) {
  const worker = vi.fn(caseWorker), focus = vi.fn();
  const open = async () => ({ ...testSolver, start() { throw new Error('Unexpected run'); }, close() {} });
  const app = new Workspace({
    caseWorker: worker, resultsWorker: () => { throw new Error('Unexpected results worker'); }, library: async () => library,
    solvers: async () => [{ ...testChoice, open }],
    httpSolver: address => ({ address, open }),
  }, { ...testHost(), focus });
  onTestFinished(() => app.dispose());
  return { app, worker, focus };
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
  await app.solvers.add('/remote/', new AbortController().signal);
  const solver = app.solvers.added[0]!.connection.value;
  session.study.setField('tmax', 15);
  app.query = 'bus';
  app.changeView('solver');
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
  expect(app.solvers.added[0]!.connection.value).toBe(solver);
  expect(app.query).toBe('');
  expect(app.solverVisited).toBe(false);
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

it('passes each tutorial step as it is done, by the workspace or the page, and ends the tutorial with its case', async () => {
  const files = [compiledFile(`${tutorialCase}.case.msgpack`, fixture)];
  const { app } = workspace({ ...selectedFiles(files), list: async () => ({ cases: selectedCases(files), favorites: [], collections: [] }) });
  await app.library.connect();
  const target = () => app.tutorial.step?.target;
  expect(app.tutorial.step).toBeNull();
  await app.startTutorial();
  const { study } = app.session!;
  expect(app.tutorial.step).toMatchObject({ target: 'solver', title: 'Simulate a fault', view: 'solver', path: ['Solver'], at: 0, sizes: [4, 4, 2] });
  app.changeView('model'); flushSync();
  expect(target()).toBe('solver');
  app.tutorial.pass('tilt'); flushSync();
  expect(target()).toBe('solver');
  app.changeView('solver'); flushSync();
  expect(target()).toBe('fault');
  study.update({ ...study.value, events: [{ type: 'out_of_service', time: 1, device: 'line' }] }); flushSync();
  expect(target()).toBe('fault');
  study.update({ ...study.value, events: [{ type: 'fault_on', time: 1, bus: 1, R: 0, X: 0.01 }] }); flushSync();
  expect(app.tutorial.step).toMatchObject({ target: 'run', at: 2 });
  app.tutorial.pass('run'); flushSync();
  expect(app.tutorial.step).toMatchObject({ target: 'plot', button: 'Next' });
  app.tutorial.pass('plot'); flushSync();
  expect(target()).toBe('network');
  app.changeView('network'); flushSync();
  expect(app.tutorial.step).toMatchObject({ target: 'color', title: 'Map the results', view: 'network', path: ['Mappings', 'Color', 'Va'], at: 5 });
  app.closeCase(); flushSync();
  expect(app.tutorial.step).toBeNull();
});

it('names the tutorial step a mapping row and its signal are controls of', () => {
  expect(mappingStep('buses/elevation')).toBe('elevation');
  expect(mappingStep('buses/elevation', 'mon.Vm')).toBe('elevation');
  expect(mappingStep('buses/elevation', 'mon.Va')).toBeUndefined();
  expect(mappingStep('buses/color', 'mon.Va')).toBe('color');
  expect(mappingStep('branches/color')).toBeUndefined();
});

it('is opening while the tutorial reads the library, and says so where it lacks the tutorial\'s case', async () => {
  const files = [smallCase()];
  let finish!: (catalog: Catalog) => void;
  const list = vi.fn(() => new Promise<Catalog>(resolve => { finish = resolve; }));
  const { app, focus } = workspace({ ...selectedFiles(files), list });
  await app.library.connect();
  const started = app.startTutorial();
  expect(app.opening).toBe(true);
  await app.startTutorial();
  expect(list).toHaveBeenCalledOnce();
  finish({ cases: selectedCases(files), favorites: [], collections: [] });
  await started;
  expect(app.opening).toBe(false);
  expect(focus).toHaveBeenLastCalledWith('welcome');
  expect(app.session).toBeNull();
  expect(app.notices.list.map(notice => notice.text)).toEqual([`${tutorialCase} is not in the library.`]);
});
