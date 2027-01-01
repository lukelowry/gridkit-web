import { linearCurve } from 'mapping';
import { stepOutputs, stepsName, stepsTable, type Quantity } from 'run';
import { expect, it } from 'vitest';
import { monitorOptions, type MonitorSettings } from './options.js';
import type { ElementPlot } from './plot.js';
import { colorDomain, plotScene, plotTokens, type PlotLook } from './scene.js';
import { scaleKey } from './trace.js';

const quantity = (output: string): Quantity => ({ key: output, label: output, scope: 'Bus', output, unit: 'p.u.', table: undefined!, columns: undefined!, count: 2 });
const [voltage, angle] = [quantity('Vm'), quantity('Va')];
const plot: ElementPlot = { x: null, y: voltage, color: null, basis: 'value', band: null, baseHz: 50, timeline: [0, 10] };
const look: PlotLook = { settings: {} as PlotLook['settings'], palettes: { sequential: 'viridis', diverging: 'balance' },
  appearance: { theme: 'light', motion: 'full', contrast: 'normal', colors: tokens => Object.fromEntries(Object.keys(tokens).map(role => [role, '#101010'])) as typeof tokens } };
const marks = (of: Partial<ElementPlot>, settings: MonitorSettings = {}) => JSON.parse(JSON.stringify(plotScene({ ...plot, ...of }, monitorOptions(settings), look).marks)) as Record<string, never>[];

it('spans a color’s own limits, else every value, and in time the run', () => {
  const auto = linearCurve([0, 1], 'all', null);
  expect(colorDomain(linearCurve([0, 1], 'all', 0), null)).toEqual({ domain: 'all', center: 0 });
  expect(colorDomain(auto, [0, 20])).toEqual({ domain: [0, 20] });
  expect(colorDomain(linearCurve([0, 1], [-1, 1], null), [0, 20])).toEqual({ domain: [-1, 1] });
  const [low, high] = colorDomain(auto, [2, 2]).domain as [number, number];
  expect([low < 2, high > 2]).toEqual([true, true]);
});

it('draws each element as a line, filled to zero only where its value starts there', () => {
  const [line, ...others] = marks({});
  expect([line!.lines, others, 'fill' in line!]).toEqual([[expect.any(String), 'Bus'], [], false]);
  expect(marks({}, { fillToZero: true })[0]!.fill).toBeCloseTo(0);
  expect('fill' in marks({ basis: 'change' }, { fillToZero: true })[0]!).toBe(false);
  // A nominal frequency is added to the deviation recorded, so zero lies that far below it.
  expect(marks({ y: quantity('busFrequency') }, { fillToZero: true })[0]!.fill).toBe(-50);
});

it('draws a quantity against another, with each element’s place at the time shown', () => {
  const [path, vertex] = marks({ x: angle });
  expect([path!.trace, vertex!.position]).toEqual([expect.any(Array), path!.trace]);
  expect(vertex!.vertices).toEqual(path!.lines);
  expect(marks({ x: angle, y: null })).toHaveLength(1);
});

it('draws a band of its bounds and mean', () => {
  const band = { table: 'groups', groups: [], fields: { least: 'l', greatest: 'g', mean: 'm' } };
  const drawn = marks({ band }, { width: 2, fillToZero: true });
  expect(drawn.map(({ name, lines, width }) => [name, lines![1], width])).toEqual([['greatest', 'groups', 1], ['least', 'groups', 1], ['mean', 'groups', 2]]);
  expect(drawn[0]!.fill).toBe('l');
});

it('colors a trace by its own scale in the palette kept for it', () => {
  const own = { colormap: 'magma', curve: linearCurve([0, 1], [0, 4], null) } as const, scale = scaleKey({ quantity: angle, basis: 'value' });
  expect(marks({})[0]!.color).toMatchObject({ value: '$series' });
  expect(marks({}, { colorBy: 'time' })[0]!.color).toMatchObject({ domain: [0, 10] });
  expect(marks({ color: angle }, { colors: { [scale]: own } })[0]!.color).toMatchObject({ colormap: 'magma', domain: [0, 4] });
});

it('draws a value of IDA’s steps as one line that holds from where each step starts', () => {
  const [size] = stepOutputs, scene = plotScene({ x: null, y: size!, color: null, basis: 'value' }, monitorOptions({ interpolation: 'linear', width: 2 }), look);
  expect(JSON.parse(JSON.stringify(scene.marks))).toEqual([{ lines: [stepsName, stepsTable], trace: '$step', interpolation: 'stepAfter', color: '#101010', width: 2 }]);
  // A step can be any size: no least span widens what a fit shows of it.
  expect(scene.space).toMatchObject({ plot: { x: { label: 'Time (s)' }, y: { label: 'IDA Step (s)' } } });
  expect('minSpan' in (scene.space as { plot: { y: object } }).plot.y).toBe(false);
});

it('keeps the axes, their limits of zoom and the page’s look without a plot', () => {
  const scene = plotScene(null, monitorOptions({ grid: false, x: { precision: 2 }, theme: { grid: { width: 3 } } }), look);
  expect(scene).toMatchObject({ marks: [], space: { plot: { x: { precision: 2, grid: false, label: null } } }, theme: { base: 'light', contrast: 4.5, grid: { width: 3, color: '#101010' } } });
  expect(Object.keys(plotTokens)).toContain('trace');
});
