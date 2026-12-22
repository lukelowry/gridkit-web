import type { Scene, View } from 'latkit';
import { beforeEach, expect, it, vi } from 'vitest';
import { Playhead, type ExportRequest } from 'workspace';
import { composition, heightFor, picture, video, videoSize, pixelsOf, type Drawing } from './export.js';

const mocks = vi.hoisted(() => ({
  made: [] as View[],
  insets: [] as View['insets'][],
  shots: [] as { pixels: readonly number[]; scale: number; views: { view: View; region: readonly number[] }[]; scenes: Scene[]; cameras: unknown[] }[],
  encode: vi.fn(async () => Uint8Array.of(137, 80)),
}));
vi.mock('latkit', async importOriginal => ({
  ...await importOriginal<typeof import('latkit')>(),
  View: { create: async (_canvas: null, scene: Scene, options: { sources: unknown; camera: unknown }) => {
    const view = { scene, ...options, at: 0, orbit: 0, fit: vi.fn(async () => null), destroy: vi.fn() } as unknown as View;
    mocks.made.push(view);
    return view;
  } },
  Shot: class {
    constructor(pixels: readonly number[], options: { scale: number; views: { view: View; region: readonly number[] }[] }) {
      mocks.insets.push(options.views[0]!.view.insets);
      mocks.shots.push({ pixels, ...options, scenes: options.views.map(({ view }) => view.scene), cameras: options.views.map(({ view }) => view.camera) });
    }
    async image() { return { encode: mocks.encode, destroy: vi.fn() }; }
    video({ fps }: { fps: number }) {
      return { frames: 0, async record(step: (time: number) => boolean, progress?: (done: { frames: number; time: number }) => void) {
        while (step(this.frames / fps)) {
          this.frames++;
          progress?.({ frames: this.frames, time: this.frames / fps });
        }
      } };
    }
  },
}));
beforeEach(() => {
  mocks.made.length = 0; mocks.shots.length = 0; mocks.insets.length = 0;
  mocks.encode.mockReset().mockResolvedValue(Uint8Array.of(137, 80));
});
const gpu = { on: vi.fn(() => vi.fn()) };
const live = (scene: Scene, camera: object, at = 0) => ({
  scene, camera, at, orbit: 2, insets: [20, 12, 20, 12], selection: [], sources: ['case', 'run'], gpu,
}) as unknown as View;
const network: Scene = { space: 'earth', theme: { base: 'dark', background: '#000000', earth: { ground: '#202020' }, text: { size: 12 } },
  marks: [{ name: 'buses', vertices: ['case', 'Bus'] }], controls: { hover: true }, ease: 0.3 };
const plot: Scene = { space: { plot: { x: { label: null }, y: { label: null } } }, theme: { base: 'light', background: '#ffffff', text: { size: 11 } },
  marks: [{ lines: ['simulation:plot', 'Trace'], trace: 'value' }] };
const shownAs = (layout: readonly [number, number], ratio = 1, text = 1): Drawing => ({ size: { layout, ratio }, framing: 'shown', text });
function running(time: number, following = false) {
  const playhead = new Playhead(vi.fn());
  playhead.extent([0, 10], false);
  const shown = { network: live(network, { center: [0, 0], zoom: 2, pitch: 0, bearing: 0 }, time), plot: live(plot, { x: [0, 10], y: [0, 2] }, time) };
  playhead.attach(shown.network); playhead.attach(shown.plot); playhead.show(time);
  const run = { playhead, range: [0, 10] as const, live: following };
  return { run, playhead, shown };
}
it('captures the actual layout and camera, preserves colors, then restores the borrowed view before writing', async () => {
  const view = live(network, { center: [1, 2], zoom: 3, bearing: 4, pitch: 30 }, 4), before = { ...view };
  const blob = await picture({ view, canvas: [800, 600] }, { ...shownAs([800, 600], 2, 1.5), format: 'png' });
  expect(view).toEqual(before);
  expect(blob.type).toBe('image/png');
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(Uint8Array.of(137, 80));
  expect(mocks.made).toHaveLength(0);
  expect(mocks.shots[0]).toMatchObject({ pixels: [1600, 1200], scale: 2, views: [{ view, region: [0, 0, 1, 1] }],
    scenes: [{ controls: { hover: false, motion: 'full' }, ease: 0, theme: { background: '#000000', text: { size: 18 } } }],
    cameras: [{ center: [1, 2], zoom: 3, bearing: 4, pitch: 30 }] });
});
it('fits a separate view without changing the live camera or layout', async () => {
  const view = live(network, { center: [1, 2], zoom: 3, pitch: 30, bearing: 10 }), before = { ...view };
  await picture({ view, canvas: [800, 600], tables: [['case', 'Bus']] },
    { ...shownAs([360, 640], 3), framing: 'fit', format: 'png' });
  expect(mocks.made[0]!.fit).toHaveBeenCalledWith({ tables: [['case', 'Bus']] });
  expect(mocks.shots[0]).toMatchObject({ pixels: [1080, 1920], scale: 3, cameras: [{ pitch: 30, bearing: 10 }] });
  expect(mocks.made[0]!.destroy).toHaveBeenCalledOnce();
  expect(view).toEqual(before);
});
it('preserves aspect, dock side and share at any pixel density', () => {
  const request: ExportRequest = { view: live(network, {}), canvas: [600, 600], plot: { views: [live(plot, {})], dock: { right: 200, bottom: 0 }, time: 'x' as const } };
  expect(composition(request, shownAs([800, 600], 2))).toEqual({ scale: 2, main: [0, 0, .75, 1], plot: [.75, 0, .25, 1] });
  const wide = composition(request, shownAs([1200, 600], 2));
  expect(wide.scale).toBe(2);
  expect(wide.main[0]).toBeCloseTo(1 / 6); expect(wide.main[2]).toBeCloseTo(.5);
  expect(composition({ ...request, canvas: [800, 450], plot: { ...request.plot!, dock: { right: 0, bottom: 150 } } }, shownAs([800, 600])))
    .toEqual({ scale: 1, main: [0, 0, 1, .75], plot: [0, .75, 1, .25] });
  expect(heightFor(request, 336)).toBe(252);
});
it.each([true, false])('scales preview placement and plot share identically in image and video (right dock: %s)', async right => {
  const { run, shown } = running(0);
  const dock = right ? { right: 200, bottom: 0 } : { right: 0, bottom: 150 };
  const request = { view: shown.network, canvas: [800 - dock.right, 600 - dock.bottom] as const, run,
    plot: { views: [shown.plot], dock, time: 'x' as const } };
  shown.network.insets = [20, 12, 20, 12];
  const before = { ...shown.network };
  const camera = { center: [1, 2] as [number, number], zoom: 4 };
  const options = { ...shownAs([800, 600], 2), placement: { x: .1, y: -.1, camera }, share: .5 };
  await picture(request, { ...options, size: { layout: [800, 600], ratio: .5 }, format: 'png' });
  await picture(request, { ...options, format: 'png' });
  await video(request, new WritableStream(), { ...options, fps: 4, from: 0, to: 1, speed: 1 });
  expect(mocks.shots).toHaveLength(3);
  for (const shot of mocks.shots) {
    expect(shot.cameras[0]).toEqual(camera);
    expect(shot.views[1]?.region).toEqual(right ? [.5, 0, .5, 1] : [0, .5, 1, .5]);
  }
  for (const insets of mocks.insets) expect(insets).toEqual(right ? [-40, -28, 80, 52] : [-10, -68, 50, 92]);
  expect(shown.network).toEqual(before);
});

it('exports all solver plots in the same order and divides the dock evenly', async () => {
  const { run, shown } = running(.5);
  const second = live(plot, { x: [0, 10], y: [2, 3] });
  const request: ExportRequest = { view: shown.network, canvas: [800, 300], run,
    plot: { views: [shown.plot, second], dock: { right: 0, bottom: 300 }, time: 'x' } };
  await picture(request, { ...shownAs([800, 600]), format: 'png' });
  expect(mocks.shots[0]!.views.slice(1).map(v => v.region)).toEqual([[0, .5, 1, .25], [0, .75, 1, .25]]);
  expect(mocks.shots[0]!.cameras.slice(1)).toEqual([shown.plot.camera, second.camera]);
});

it('uses encoder dimensions for both preview and video', () => {
  expect(pixelsOf(videoSize({ layout: [401, 301], ratio: 1 }))).toEqual([400, 300]);
});
it('previews and records the same plot bounds, colors and arrangement, restoring playback afterward', async () => {
  const { run, playhead, shown } = running(.5);
  playhead.play();
  const request: ExportRequest & { run: typeof run } = { view: shown.network, canvas: [600, 600], run, plot: { views: [shown.plot], dock: { right: 200, bottom: 0 }, time: 'x' as const } };
  const options = shownAs([800, 600]);
  await picture(request, { ...options, format: 'png', frame: { at: 1, turn: 0, span: [1, 2] } });
  const preview = mocks.shots[0]!;
  const progress = vi.fn();
  await video(request, new WritableStream(), { ...options, fps: 4, from: 1, to: 2, speed: .5, orbit: 6, progress });
  const recording = mocks.shots[1]!;
  expect(recording.cameras).toEqual(preview.cameras);
  expect(recording.scenes).toEqual(preview.scenes);
  expect(recording.views.map(v => v.region)).toEqual(preview.views.map(v => v.region));
  expect(recording.scenes[1]).toMatchObject({ theme: { background: '#ffffff' } });
  expect(progress).toHaveBeenCalledTimes(8);
  expect(progress).toHaveBeenLastCalledWith(1);
  expect([...playhead.views]).toEqual([shown.network, shown.plot]);
  expect([playhead.time, playhead.playing, shown.network.at, run.live]).toEqual([.5, true, .5, false]);
  expect(shown.network.camera).toMatchObject({ bearing: 0 });
  for (const view of mocks.made) expect(view.destroy).toHaveBeenCalledOnce();
});
it.each([
  { from: .1, to: .4, speed: 1, fps: 30, frames: 9 },
  { from: .1, to: .8, speed: 1, fps: 30, frames: 21 },
  { from: 1234.1, to: 1234.2, speed: .25, fps: 60, frames: 24 },
  { from: .1, to: .80001, speed: 1, fps: 30, frames: 22 },
  { from: .1, to: .101, speed: 2, fps: 24, frames: 1 },
])('records $frames frames from $from to $to at $fps fps and speed $speed', async ({ from, to, speed, fps, frames }) => {
  const { run, shown } = running(.5);
  const progress = vi.fn();
  await video({ view: shown.network, canvas: [600, 600], run }, new WritableStream(), {
    ...shownAs([600, 600]), fps, from, to, speed, progress,
  });
  expect(progress).toHaveBeenCalledTimes(frames);
  expect(progress).toHaveBeenLastCalledWith(1);
});
it.each(['y', null] as const)('keeps signal coordinates when fitting a video with time on %s', async time => {
  const { run, shown } = running(.5);
  shown.plot.camera = { x: [-.4, .4], y: [0, 10] };
  const request = { view: shown.network, canvas: [600, 600] as const, run, plot: { views: [shown.plot], dock: { right: 200, bottom: 0 }, time } };
  await video(request, new WritableStream(), { ...shownAs([800, 600]), framing: 'fit', fps: 4, from: 1, to: 2, speed: 1 });
  expect(mocks.shots[0]!.cameras[1]).toEqual({ x: [-.4, .4], y: time === 'y' ? [1, 2] : [0, 10] });
  expect(shown.plot.camera).toEqual({ x: [-.4, .4], y: [0, 10] });
});

it('draws each frame at its own time without seeking or pausing the following run', async () => {
  const { run, playhead, shown } = running(10, true);
  await video({ view: shown.network, canvas: [800, 600], run }, new WritableStream(), { ...shownAs([800, 600]), fps: 2, from: 0, to: 1, speed: 1 });
  expect([run.live, playhead.time]).toEqual([true, 10]);
});
it('serializes overlapping previews and restores the view after a failed capture', async () => {
  const view = live(network, { zoom: 3, bearing: 0 }), before = { ...view };
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  mocks.encode.mockImplementationOnce(async () => { await gate; throw new Error('Lost GPU'); });
  const request: ExportRequest = { view, canvas: [800, 600] };
  const first = picture(request, { ...shownAs([800, 600]), format: 'png' });
  const failed = expect(first).rejects.toThrow('Lost GPU');
  const second = picture(request, { ...shownAs([800, 600]), format: 'png' });
  await vi.waitFor(() => expect(mocks.shots).toHaveLength(1));
  release(); await failed; await second;
  expect(mocks.shots).toHaveLength(2); expect(view).toEqual(before);
});

it('scales each explicit label in its native unit and restores the interactive scene', async () => {
  const scene: Scene = { space: 'plane', marks: [
    { vertices: ['case', 'Bus'], label: { text: '$name', size: { units: 0.5 }, place: 'right' } },
    { edges: ['case', 'Branch'], label: { text: '$name', size: 10 } },
  ] };
  const view = live(scene, { zoom: 1 });
  await picture({ view, canvas: [240, 180] }, { ...shownAs([240, 180], 1, 2), format: 'png' });
  expect(mocks.shots[0]?.scenes[0]?.marks).toMatchObject([
    { label: { size: { units: 1 }, place: 'right' } }, { label: { size: 20 } },
  ]);
  expect(view.scene).toBe(scene);
});
