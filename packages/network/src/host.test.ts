import type { OpenCase } from 'case';
import type { Source } from 'latkit';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { undocked } from './dock.js';
import type { Drawing } from './drawing.js';
import { NetworkHost } from './host.svelte.js';

const mocks = vi.hoisted(() => ({ latkit: vi.fn(), create: vi.fn(), install: vi.fn() }));
vi.mock('renderer', async original => ({ ...await original<object>(), latkit: mocks.latkit, renderSignal: (signal: AbortSignal) => signal }));
vi.mock('latkit', async original => ({ ...await original<object>(), View: { create: mocks.create } }));
vi.mock('./data.js', () => ({ NetworkData: class { sources = []; install = mocks.install; destroy() {} } }));

const canvas = {} as HTMLCanvasElement, timeout = Object.assign(new Error('drawing timed out'), { code: 'timeout' });
/** A view whose next frame is drawn when the test says, or at once. */
function fakeView() {
  let camera: object = { center: [0, 0], zoom: 4 };
  const listeners = new Map<string, (event: never) => void>(), moves = vi.fn((next: object) => { camera = { ...camera, ...next }; });
  return { listeners, moves, failures: [], waiting: ['compiling'], insets: [0, 0, 0, 0], scene: {}, sources: [] as readonly Source[],
    done: vi.fn(async () => {}), destroy: vi.fn(), fit: vi.fn(async () => camera),
    on(type: string, listener: (event: never) => void) { listeners.set(type, listener); },
    get camera() { return camera; }, set camera(next) { moves(next); } };
}
function held<T = void>() {
  let resolve!: (value: T) => void, reject!: (cause: unknown) => void;
  return { promise: new Promise<T>((done, failed) => { resolve = done; reject = failed; }), resolve, reject };
}
const drawingOf = (rest: { readonly [K in keyof Drawing]?: K extends 'scene' ? object : Drawing[K] } = {}) => ({ scene: { ease: 1 }, space: 'plane', tables: [['case', 'Bus']],
  failures: errors => errors.map(({ reason }) => ({ path: 'network', message: reason })), ...rest }) as Drawing;

let view: ReturnType<typeof fakeView>;
beforeEach(() => {
  view = fakeView();
  mocks.latkit.mockReset().mockResolvedValue({});
  mocks.install.mockReset().mockResolvedValue(undefined);
  mocks.create.mockReset().mockImplementation(async (_, scene, { sources }) => Object.assign(view, { scene, sources }));
});
function testHost(drawing = drawingOf()) {
  const shown = { drawing, sources: [] as readonly Source[], dock: undocked };
  const host = new NetworkHost({ opened: { document: { count: () => 2 } } as unknown as OpenCase, drawing: () => shown.drawing, sources: () => shown.sources,
    dock: () => shown.dock });
  onTestFinished(() => host.destroy());
  return { host, shown };
}
const settled = () => new Promise(resolve => { setTimeout(resolve); });

it('shows a view from its first complete frame, framed, and lets it ease from then on', async () => {
  const frame = held(), { host } = testHost();
  view.done.mockReturnValueOnce(frame.promise);
  await host.show(canvas);
  // Given no camera, latkit draws only the background until the fit applies.
  expect(mocks.create.mock.calls[0]![2]).not.toHaveProperty('camera');
  expect(view.fit).toHaveBeenCalledExactlyOnceWith({ tables: [['case', 'Bus']] });
  expect([host.presented, host.ready, view.scene]).toEqual([false, false, { ease: 0 }]);
  frame.resolve();
  await settled();
  expect([host.presented, host.ready, host.drawn, view.scene]).toEqual([true, true, true, { ease: 1 }]);
  host.retry(canvas);
  expect([host.presented, view.destroy.mock.calls.length]).toEqual([false, 1]);
});

it('reports a first frame that never came once, and opens another view when asked', async () => {
  view.done.mockRejectedValueOnce(timeout);
  const { host, shown } = testHost();
  await host.show(canvas);
  await settled();
  expect(host.fault).toBe('drawing timed out (compiling). Open Model to inspect the case.');
  expect(view.done).toHaveBeenCalledTimes(1);
  shown.drawing = drawingOf();
  await host.update();
  expect([host.ready, view.done.mock.calls.length]).toEqual([false, 1]);
  host.retry(canvas);
  await settled();
  expect([host.ready, host.fault, mocks.create.mock.calls.length]).toEqual([true, '', 2]);
});

it('says why latkit could not start, and starts again when asked', async () => {
  const { host } = testHost();
  mocks.latkit.mockRejectedValueOnce(new Error('could not load latkit', { cause: new TypeError('Load failed') }));
  await host.show(canvas);
  expect(host.fault).toBe('could not load latkit: Load failed');
  mocks.latkit.mockRejectedValueOnce(Object.assign(new Error('WebGL2 is unavailable'), { code: 'unsupported' }));
  host.retry(canvas);
  await settled();
  expect(host.fault).toBe('WebGL2 unavailable. Enable hardware acceleration or open Model.');
  host.retry(canvas);
  await settled();
  expect([host.fault, host.ready]).toEqual(['', true]);
});

it('reports a frame or a fit that fails instead of showing a blank view', async () => {
  view.done.mockRejectedValueOnce(new Error('GPU pipeline failed'));
  const first = testHost().host;
  await first.show(canvas);
  await settled();
  expect([first.fault, first.ready]).toEqual(['GPU pipeline failed', false]);
  view = fakeView();
  view.fit.mockRejectedValueOnce(new Error('camera fit failed'));
  const { host } = testHost();
  await host.show(canvas);
  await settled();
  expect([host.fault, host.ready]).toEqual(['camera fit failed', false]);
});

it('draws again only in a new page once latkit stops', async () => {
  const { host } = testHost();
  await host.show(canvas);
  view.listeners.get('error')!(Object.assign(new Error('latkit stopped', { cause: new Error('out of memory') }), { code: 'stopped' }) as never);
  expect([host.stopped, host.fault]).toEqual([true, 'latkit stopped: out of memory']);
});

it('leaves a camera the site places where it is, and turns it alone', async () => {
  const { host, shown } = testHost(drawingOf({ camera: { zoom: 4 } }));
  await host.show(canvas);
  await settled();
  expect(mocks.create.mock.calls[0]![2]).toMatchObject({ camera: { zoom: 4 } });
  shown.drawing = drawingOf({ camera: { zoom: 4, pitch: 45 } });
  await host.update();
  expect(view.moves).toHaveBeenLastCalledWith({ pitch: 45 });
  shown.drawing = drawingOf({ camera: { zoom: 4, pitch: 45 } });
  await host.update();
  expect(view.moves).toHaveBeenCalledTimes(1);
  shown.drawing = drawingOf({ camera: { zoom: 4 } });
  await host.update();
  expect(view.moves).toHaveBeenLastCalledWith({ pitch: 0 });
  expect(view.fit).not.toHaveBeenCalled();
  // In another space nothing is where it was.
  shown.drawing = drawingOf({ camera: { zoom: 4 }, space: 'globe' });
  await host.update();
  expect(view.fit).toHaveBeenCalledTimes(1);
});

it('frames the case again beside a dock that moves, unless its user moved the camera', async () => {
  const { host, shown } = testHost();
  await host.show(canvas);
  await settled();
  host.layout();
  expect(view.fit).toHaveBeenCalledTimes(1);
  shown.dock = { right: 400, bottom: 0 };
  host.layout();
  expect(view.fit).toHaveBeenCalledTimes(2);
  await settled();
  view.camera = { zoom: 9 };
  shown.dock = undocked;
  host.layout();
  expect(view.fit).toHaveBeenCalledTimes(2);
});

it('frames the case along with a dock that moves, each fit once the one before it has applied', async () => {
  const { host, shown } = testHost();
  await host.show(canvas);
  await settled();
  const fit = held<object>();
  view.fit.mockReturnValueOnce(fit.promise);
  for (const right of [100, 200, 300]) {
    shown.dock = { right, bottom: 0 };
    host.layout();
  }
  expect(view.fit).toHaveBeenCalledTimes(2);
  fit.resolve(view.camera);
  await settled();
  expect(view.fit).toHaveBeenCalledTimes(3);
});

it('leaves the view that a retry replaced', async () => {
  const opening = held<ReturnType<typeof fakeView>>(), { host } = testHost(), old = fakeView();
  mocks.create.mockReturnValueOnce(opening.promise);
  const first = host.show(canvas);
  await settled();
  host.retry(canvas);
  await settled();
  expect(host.ready).toBe(true);
  opening.resolve(old);
  await first;
  expect([host.view, host.ready, host.fault, old.destroy.mock.calls.length]).toEqual([view, true, '', 1]);
});

it('ignores a frame that fails after the case closes', async () => {
  const frame = held(), { host } = testHost();
  view.done.mockReturnValueOnce(frame.promise);
  await host.show(canvas);
  host.destroy();
  frame.reject(timeout);
  await settled();
  expect(host.fault).toBe('');
});

it('keeps showing one drawing until the last asked for is read and drawn', async () => {
  const { host, shown } = testHost(), next = (name: string) => drawingOf({ scene: { ease: 1, title: name } });
  await host.show(canvas);
  await settled();
  const reads = [held(), held()] as const, frame = held();
  mocks.install.mockReturnValueOnce(reads[0].promise).mockReturnValueOnce(reads[1].promise);
  view.done.mockReturnValueOnce(frame.promise);
  shown.drawing = next('stale');
  const stale = host.update();
  expect([host.ready, host.drawn]).toEqual([true, false]);
  shown.drawing = next('latest');
  const latest = host.update();
  await host.update();
  expect(mocks.install).toHaveBeenCalledTimes(3);
  reads[0].resolve();
  await stale;
  expect(view.scene).toEqual({ ease: 1 });
  reads[1].resolve();
  await latest;
  expect([view.scene, host.drawn]).toEqual([{ ease: 1, title: 'latest' }, false]);
  frame.resolve();
  await settled();
  expect(host.drawn).toBe(true);
});

it('waits for a frame of what the run adds, without reading the case again', async () => {
  const { host, shown } = testHost(), source = {} as Source;
  await host.show(canvas);
  await settled();
  shown.sources = [source];
  const frame = held();
  view.done.mockReturnValueOnce(frame.promise);
  await host.update();
  expect([view.sources, host.drawn, mocks.install.mock.calls.length]).toEqual([[source], false, 1]);
  frame.resolve();
  await settled();
  expect(host.drawn).toBe(true);
});

it('says what latkit draws as if unset, and recovers from a drawing it refuses', async () => {
  const { host, shown } = testHost();
  await host.show(canvas);
  await settled();
  Object.assign(view, { failures: [{ reason: 'Missing field.' }] });
  view.listeners.get('failures')!(undefined as never);
  expect(host.issues).toBe('network: Missing field.');
  mocks.install.mockRejectedValueOnce(new Error('The worker stopped.'));
  shown.drawing = drawingOf();
  await host.update();
  expect(host.fault).toBe('The worker stopped.');
  shown.drawing = drawingOf();
  await host.update();
  await settled();
  expect([host.fault, host.drawn]).toEqual(['', true]);
});
