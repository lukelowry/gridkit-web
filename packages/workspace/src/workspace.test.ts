import { expect, it, onTestFinished, vi } from 'vitest';
import { selectedCases, selectedFiles, type Library } from 'library';
import { testSolver } from '../../solver/test/solver.js';
import { Workspace } from './workspace.svelte.js';
import { caseWorker, smallCase, testChoice } from '../test/cases.js';
import { testHost } from '../test/host.js';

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
