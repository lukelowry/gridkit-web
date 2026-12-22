import { beforeEach, expect, it, vi } from 'vitest';
import type { NetworkScene, OpenCase } from 'workspace';
import { undocked, NetworkHost } from './network-host.svelte.js';

const mocks = vi.hoisted(() => ({
  load: vi.fn(), done: vi.fn(), fit: vi.fn(), show: vi.fn(), open: vi.fn(), destroy: vi.fn(), created: vi.fn(),
}));
vi.mock('../ui/latkit.js', () => ({ latkit: mocks.load }));
vi.mock('workspace', () => ({
  dataset: 'case', spaceOf: () => 'plane', sceneTables: () => new Set(['Bus']), renderSignal: (signal: AbortSignal) => signal,
  errorMessage: (cause: unknown) => (cause as Error).message,
}));
vi.mock('./view.js', () => ({ CaseView: class {
  constructor() { mocks.created(); }
  issues = [];
  input: NetworkScene | undefined;
  view = { done: mocks.done, fit: mocks.fit, on: vi.fn(), insets: [0, 0, 0, 0], waiting: ['compiling'] };
  open(canvas: unknown, input: NetworkScene, options: unknown) { this.input = input; return mocks.open(canvas, input, options); }
  bind() {}
  async show(input: NetworkScene, signal: AbortSignal) {
    await mocks.show(input, signal);
    signal.throwIfAborted();
    this.input = input;
  }
  draw() {}
  destroy() { mocks.destroy(); }
} }));

const canvas = {} as HTMLCanvasElement;
const timeout = Object.assign(new Error('drawing timed out'), { code: 'timeout' });
const opened = { summary: { counts: new Map() } } as unknown as OpenCase;
const makeHost = (scene = {} as NetworkScene, readScene = () => scene) => new NetworkHost({
  case: () => opened, scene: readScene, extra: () => [], dock: () => undocked,
  listen: () => {},
});
beforeEach(() => {
  vi.clearAllMocks();
  mocks.load.mockReset().mockResolvedValue({});
  mocks.open.mockReset().mockResolvedValue(undefined);
  mocks.show.mockReset().mockResolvedValue(undefined);
  mocks.fit.mockReset().mockResolvedValue({});
  mocks.done.mockReset().mockResolvedValue(undefined);
});

it('reports a first-frame timeout instead of retrying indefinitely; retry rebuilds the view', async () => {
  mocks.done.mockRejectedValueOnce(timeout);
  const host = makeHost();
  host.activate(true);
  await host.show(canvas);
  await vi.waitFor(() => expect(host.fault).toContain('drawing timed out (compiling).'));
  expect(mocks.done).toHaveBeenCalledTimes(1);
  expect(host.ready).toBe(false);
  host.update();
  expect(host.fault).toContain('drawing timed out');
  host.retry(canvas);
  await vi.waitFor(() => expect(host.ready).toBe(true));
  expect(mocks.created).toHaveBeenCalledTimes(2);
  expect(mocks.destroy).toHaveBeenCalledTimes(1);
  expect(host.fault).toBe('');
  host.destroy();
});

it('shows a view only once its first fit applies, never the camera it opened with', async () => {
  let fitted!: (camera: unknown) => void, complete!: () => void;
  mocks.done.mockReturnValueOnce(new Promise<void>(resolve => { complete = resolve; }));
  mocks.fit.mockReturnValueOnce(new Promise(resolve => { fitted = resolve; }));
  const host = makeHost();
  vi.spyOn(host, 'framed').mockReturnValue([['case', 'Bus']]);
  host.activate(true);
  await host.show(canvas);
  // Given no camera, latkit draws only the background until the fit applies.
  expect(mocks.open.mock.calls[0]![2]).not.toHaveProperty('camera');
  expect(host.presented).toBe(false);
  fitted({});
  await vi.waitFor(() => expect(host.presented).toBe(true));
  expect(host.ready).toBe(false);
  expect(host.drawn).toBe(false);
  complete();
  await vi.waitFor(() => expect(host.ready).toBe(true));
  host.retry(canvas);
  expect(host.presented).toBe(false);
  host.destroy();
});

it('changes pitch live without restoring the initial zoom on unrelated updates', async () => {
  let scene = { camera: { zoom: 4 } } as NetworkScene;
  const host = makeHost(scene, () => scene);
  host.activate(true);
  await host.show(canvas);
  const view = host.opened!.view;
  const set = vi.fn();
  Object.defineProperty(view, 'camera', { set });
  scene = { ...scene, camera: { zoom: 4, pitch: 45 } };
  await host.update();
  expect(set).toHaveBeenCalledWith({ pitch: 45 });
  scene = { ...scene };
  await host.update();
  expect(set).toHaveBeenCalledTimes(1);
  scene = { ...scene, camera: { zoom: 4 } };
  await host.update();
  expect(set).toHaveBeenLastCalledWith({ pitch: 0 });
  expect(mocks.fit).not.toHaveBeenCalled();
  host.destroy();
});

it('shows at once a view whose settings place its camera', async () => {
  const camera = { center: [-120, 40], zoom: 5 };
  const host = makeHost({ camera } as unknown as NetworkScene);
  vi.spyOn(host, 'framed').mockReturnValue([['case', 'Bus']]);
  host.activate(true);
  await host.show(canvas);
  expect(mocks.open.mock.calls[0]![2]).toMatchObject({ camera });
  expect(mocks.fit).not.toHaveBeenCalled();
  expect(host.presented).toBe(true);
  host.destroy();
});

it('says why latkit could not load', async () => {
  mocks.load.mockRejectedValueOnce(new Error('could not load latkit', { cause: new TypeError('Load failed') }));
  const host = makeHost();
  host.activate(true);
  await host.show(canvas);
  expect(host.fault).toBe('could not load latkit: Load failed');
  host.destroy();
});

it('says what to change when the browser has no WebGL2', async () => {
  mocks.load.mockRejectedValueOnce(Object.assign(new Error('WebGL2 is unavailable'), { code: 'unsupported' }));
  const host = makeHost();
  host.activate(true);
  await host.show(canvas);
  expect(host.fault).toBe('WebGL2 unavailable. Enable hardware acceleration or open Model.');
  host.destroy();
});

it('surfaces a non-timeout first-frame failure', async () => {
  mocks.done.mockRejectedValueOnce(new Error('GPU pipeline failed'));
  const host = makeHost();
  host.activate(true);
  await host.show(canvas);
  await vi.waitFor(() => expect(host.fault).toBe('GPU pipeline failed'));
  expect(host.ready).toBe(false);
  host.destroy();
});

it('ignores an old view that finishes opening after a retry', async () => {
  let resolve!: () => void;
  mocks.open.mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
  const host = makeHost();
  host.activate(true);
  const opening = host.show(canvas);
  await vi.waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
  host.retry(canvas);
  await vi.waitFor(() => expect(host.ready).toBe(true));
  const replacement = host.opened;
  resolve();
  await opening;
  expect(host.opened).toBe(replacement);
  expect(host.ready).toBe(true);
  expect(host.fault).toBe('');
  expect(mocks.destroy).toHaveBeenCalledTimes(1);
  host.destroy();
});

it('reports a failed initial camera fit instead of marking a blank view ready', async () => {
  mocks.fit.mockRejectedValueOnce(new Error('camera fit failed'));
  const host = makeHost();
  vi.spyOn(host, 'framed').mockReturnValue([['case', 'Bus']]);
  host.activate(true);
  await host.show(canvas);
  await vi.waitFor(() => expect(host.fault).toBe('camera fit failed'));
  expect(host.ready).toBe(false);
  host.destroy();
});

it('resumes a hidden canvas on return without reporting its expected timeout as failure', async () => {
  let reject!: (error: unknown) => void;
  mocks.done.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  const host = makeHost();
  host.activate(true);
  await host.show(canvas);
  host.activate(false);
  reject(timeout);
  await Promise.resolve();
  expect(host.fault).toBe('');
  host.activate(true);
  await host.show(canvas);
  await vi.waitFor(() => expect(host.ready).toBe(true));
  host.destroy();
});

it('ignores a late frame failure after the case is closed', async () => {
  let reject!: (error: unknown) => void;
  mocks.done.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  const host = makeHost();
  host.activate(true);
  await host.show(canvas);
  host.destroy();
  reject(timeout);
  await Promise.resolve();
  expect(host.fault).toBe('');
});

it('keeps the framed view visible and waits for the latest mapping and its frame before export', async () => {
  let scene = {} as NetworkScene;
  const host = makeHost(scene, () => scene);
  host.activate(true);
  await host.show(canvas);
  expect(host.ready).toBe(true);

  let finishFirst!: () => void, finishSecond!: () => void, drawFrame!: () => void;
  mocks.show.mockReturnValueOnce(new Promise<void>(resolve => { finishFirst = resolve; }))
    .mockReturnValueOnce(new Promise<void>(resolve => { finishSecond = resolve; }));
  mocks.done.mockReturnValueOnce(new Promise<void>(resolve => { drawFrame = resolve; }));
  scene = { ...scene };
  expect(host.drawn).toBe(false);
  const stale = host.update();
  expect(host.presented).toBe(true);
  expect(host.ready).toBe(true);
  expect(host.drawn).toBe(false);
  scene = { ...scene };
  const latest = host.update();
  await host.update();
  expect(mocks.show).toHaveBeenCalledTimes(2);
  finishFirst();
  await stale;
  expect(host.drawn).toBe(false);
  finishSecond();
  await latest;
  expect(host.drawn).toBe(false);
  drawFrame();
  await vi.waitFor(() => expect(host.drawn).toBe(true));
  host.destroy();
});

it('ignores a completed frame from a mapping superseded while drawing', async () => {
  let scene = {} as NetworkScene;
  const host = makeHost(scene, () => scene);
  host.activate(true);
  await host.show(canvas);
  let drawOld!: () => void, drawLatest!: () => void;
  mocks.done.mockReturnValueOnce(new Promise<void>(resolve => { drawOld = resolve; }))
    .mockReturnValueOnce(new Promise<void>(resolve => { drawLatest = resolve; }));
  scene = { ...scene };
  await host.update();
  scene = { ...scene };
  await host.update();
  drawOld();
  await Promise.resolve();
  expect(host.drawn).toBe(false);
  drawLatest();
  await vi.waitFor(() => expect(host.drawn).toBe(true));
  host.destroy();
});
