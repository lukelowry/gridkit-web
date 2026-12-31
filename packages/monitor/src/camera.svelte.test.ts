import type { Quantity } from 'run';
import { expect, it } from 'vitest';
import { PlotCamera } from './camera.svelte.js';
import { monitorOptions, type MonitorSettings } from './options.js';
import type { Trace } from './trace.js';

const quantity = (output: string) => ({ key: output, output, scope: 'Bus' }) as Quantity;
const [voltage, angle] = [quantity('Vm'), quantity('Va')], trace: Trace = { x: null, y: voltage, color: null, basis: 'value' };
function opened(settings: MonitorSettings = {}) {
  const camera = new PlotCamera({ timeline: [0, 20], clock: { time: 8 } });
  camera.frame(trace, monitorOptions(settings));
  return camera;
}

it('frames the whole run, or the times that follow playback', () => {
  expect(opened().commanded).toEqual({ x: [0, 20], y: null });
  const follow = (follow: MonitorSettings['follow'] & string) => opened({ follow, windowSeconds: 4 }).commanded;
  expect(follow('trail')).toEqual({ x: [4, 8], y: null, follow: 'trail' });
  expect(follow('center')).toEqual({ x: [6, 10], y: null, follow: 'center' });
  expect(follow('page')).toEqual({ x: [0, 4], y: null, follow: 'page' });
  expect(opened({ xRange: { time: [1, 4] }, yRange: { 'value:Vm': [0, 2], 'value:Va': [5, 6] } }).commanded).toEqual({ x: [1, 4], y: [0, 2] });
});

it('commands nothing for what a gesture did or a style changed, and opens again where it was left', () => {
  const camera = opened(), { commanded } = camera;
  camera.leave({ x: [1, 2], y: [.8, 1.2] });
  camera.frame(trace, monitorOptions({ width: 4, grid: false }));
  expect(camera.commanded).toBe(commanded);
  expect(camera.opening).toEqual({ x: [1, 2], y: [.8, 1.2] });
  // Another quantity unpins the values and keeps the times.
  camera.frame({ ...trace, y: angle }, monitorOptions());
  expect(camera.commanded).toEqual({ x: [1, 2], y: null });
  camera.fit();
  expect(camera.commanded).toEqual({ x: [0, 20], y: null });
});

it('applies a limit at once, and keeps the times a gesture left as the values’ limits change', () => {
  const camera = opened();
  camera.leave({ x: [1, 2], y: null });
  camera.frame(trace, monitorOptions({ yRange: { 'value:Vm': [0, 2] } }));
  expect(camera.commanded).toEqual({ x: [1, 2], y: [0, 2] });
  camera.frame(trace, monitorOptions({ xRange: { time: [3, 4] } }));
  expect(camera.commanded).toEqual({ x: [3, 4], y: null });
});

it('leaves a quantity across to be fitted, following no time', () => {
  const camera = opened(), across: Trace = { ...trace, x: angle }, following = monitorOptions({ follow: 'trail' });
  camera.leave({ x: [1, 2], y: null });
  camera.frame(across, following);
  expect(camera.commanded).toEqual({ x: null, y: null });
  camera.leave({ x: [-1, 1], y: null });
  camera.frame({ ...across, y: angle }, following);
  expect(camera.commanded).toEqual({ x: [-1, 1], y: null });
  // Time runs up the plot of one quantity across.
  camera.frame({ ...trace, x: voltage, y: null }, following);
  expect(camera.commanded).toEqual({ x: null, y: [0, 20] });
});
