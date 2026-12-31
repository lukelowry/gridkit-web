import ieee39 from '../../../library/cases/IEEE39/IEEE39.case.json';
import { loadTestLatkit } from 'solver/test/latkit.ts';
import { linearCurve } from 'mapping';
import type { Quantity } from 'run';
import { beforeAll, expect, it } from 'vitest';
import { testRuns } from '../test/run.js';
import { monitorOptions } from './options.js';
import { bandOf, canColor, colorMapping, colorScale, displayOf, keysOf, quantityLabel, scaleKey, signalMenu, traced, traceOf, traceTitle, type Trace } from './trace.js';

const branch = String(ieee39.devices.find(device => device.class === 'Branch')!.id), machine = ieee39.devices.find(device => device.class.startsWith('Gen'))!;
let quantities: readonly Quantity[], named: (output: string, scope?: string) => Quantity;
beforeAll(async () => {
  await loadTestLatkit();
  const { simulation, start } = testRuns(ieee39, [{ class: 'Bus', variables: ['Va', 'Vm'], ids: ['1', '2'] },
    { class: 'Branch', variables: ['p1'], ids: [branch] }, { class: machine.class, variables: ['p1'], ids: [String(machine.id)] }]);
  const { run } = await start(0);
  ({ quantities } = run);
  named = (output, scope = 'Bus') => quantities.find(quantity => quantity.output === output && quantity.scope === scope)!;
  simulation.close();
});
const over = (y: Quantity | null, rest: Partial<Trace> = {}): Trace => ({ x: null, y, color: null, basis: 'value', ...rest });

it('shows bus voltage until told otherwise, and restores by name what a run records', () => {
  const nothing = { x: null, y: null, color: null, basis: 'value' } as const;
  expect(traceOf(nothing, quantities)).toEqual(over(named('Vm')));
  expect(traceOf(nothing, quantities.filter(({ output }) => output !== 'Vm')).y).toBe(quantities[0]);
  expect(traceOf(nothing, [])).toEqual(over(null));
  const trace = over(named('Vm'), { x: named('Va'), color: named('busFrequency'), basis: 'percent' });
  expect(traceOf(keysOf(trace), quantities)).toEqual(trace);
  // What another run does not record leaves the rest.
  expect(traceOf(keysOf(trace), quantities.filter(({ output }) => output !== 'Va' && output !== 'busFrequency'))).toEqual(over(named('Vm'), { basis: 'percent' }));
});

it('moves time between axes, and keeps only quantities the lines share', () => {
  const [angle, voltage, power] = [named('Va'), named('Vm'), named('p1', 'Branch')], trace = over(voltage);
  expect(traced(trace, { y: null })).toEqual({ ...trace, x: voltage, y: null });
  expect(traced(traced(trace, { y: null })!, { x: null })).toEqual(trace);
  expect(traced(trace, { x: null, y: null })).toBeNull();
  expect(traced(trace, { x: angle })).toEqual({ ...trace, x: angle });
  // A quantity of other elements across the plot cannot be, and one up it takes the plot over.
  expect(traced(trace, { x: power })).toBeNull();
  expect(traced({ ...trace, x: angle, color: angle }, { y: power })).toEqual(over(power));
  expect([canColor(trace, angle), canColor(trace, power)]).toEqual([true, false]);
  expect(traced(trace, { color: power })).toBeNull();
  // An angle has no percent.
  expect(traced({ ...trace, basis: 'percent' }, { y: angle })!.basis).toBe('change');
});

it('groups only series over time, and shares one band between both frequencies', () => {
  const voltage = named('Vm'), dense = over({ ...voltage, count: 1025 });
  expect(displayOf(over(voltage), 'auto')).toEqual({ canGroup: true, grouped: false, canFillToZero: true });
  expect(displayOf(dense, 'auto')).toEqual({ canGroup: true, grouped: true, canFillToZero: false });
  expect(displayOf(dense, 'lines').grouped).toBe(false);
  expect(displayOf({ ...dense, color: voltage }, 'range')).toEqual({ canGroup: false, grouped: false, canFillToZero: true });
  expect(displayOf({ ...dense, x: voltage }, 'range')).toEqual({ canGroup: false, grouped: false, canFillToZero: false });
  expect(displayOf(over(voltage, { basis: 'change' }), 'auto').canFillToZero).toBe(false);
  const [frequency, deviation] = [named('busFrequency'), named('frequencyDeviation')];
  expect(bandOf(over(frequency), 'all', quantities)).toEqual(bandOf(over(deviation), 'all', quantities));
  // Percent of a deviation is not percent of the frequency.
  expect(bandOf(over(frequency, { basis: 'percent' }), 'all', quantities).quantity).toBe(frequency);
});

it('keeps colors by the quantity as measured, wherever it is drawn', () => {
  const voltage = named('Vm'), angle = named('Va');
  expect(colorScale(over(voltage), 'series')).toBeNull();
  expect(colorScale(over(voltage), 'time')).toEqual({ quantity: null, basis: 'value' });
  expect(colorScale(over(voltage), 'x')).toEqual(colorScale(over(voltage), 'time'));
  const scale = colorScale(over(voltage, { color: angle, basis: 'change' }), 'series')!;
  expect(scaleKey(scale)).toBe(scaleKey(colorScale(over(voltage, { x: angle }), 'x')!));
  expect(scaleKey(scale)).not.toBe(scaleKey(colorScale(over(angle, { basis: 'change' }), 'value')!));
  const options = monitorOptions({ palette: 'viridis' });
  expect(colorMapping(null, monitorOptions(), '#123456')).toMatchObject({ kind: 'series', palette: { colors: { 0: '#123456' } } });
  expect(colorMapping(scale, options, '')).toMatchObject({ kind: 'colormap', field: 'mon.Va', palette: 'viridis', curve: { center: null } });
  expect(colorMapping({ quantity: angle, basis: 'change' }, monitorOptions(), '')).toMatchObject({ palette: 'diverging', curve: { center: 0 } });
  const own = { colormap: 'magma', curve: linearCurve([0, 1], [-1, 1], null) } as const;
  expect(colorMapping(scale, { ...options, colors: { [scaleKey(scale)]: own } }, '')).toMatchObject({ palette: 'magma', curve: own.curve });
});

it('names a plot, and lists quantities by class with what the solver derives apart', () => {
  const voltage = named('Vm'), frequency = named('busFrequency'), power = named('p1', 'Branch');
  expect(traceTitle(over(null), [])).toBe('Results');
  expect(traceTitle(over(voltage), quantities)).toBe('Vm');
  expect(traceTitle({ ...over(null), x: voltage }, quantities)).toBe('Time vs Vm');
  expect(traceTitle(over(frequency, { x: voltage, basis: 'percent' }), quantities)).toBe('Bus frequency (%) vs Vm');
  // Two classes record an output of this name.
  expect(quantityLabel(quantities, power)).toBe('Branch p1');
  const chosen: (Quantity | null)[] = [], menu = signalMenu(quantities, over(voltage), y => chosen.push(y));
  expect(menu.map(({ label, mark }) => [label, mark])).toEqual([['Bus', 'results:Bus'], ['Branch', 'results:Branch'], [machine.class, 'results:' + machine.class], ['Derived', 'results:Derived']]);
  expect(menu[0]).toMatchObject({ count: 2, selected: true, groups: [[{ label: 'Va', checked: false }, { label: 'Vm', checked: true, mark: 'results:Bus/Vm' }]] });
  const time = signalMenu(quantities, over(voltage, { x: named('Va') }), y => chosen.push(y))[0]!;
  expect(time).toMatchObject({ label: 'Time', checked: false });
  if ('run' in time) time.run();
  expect(chosen).toEqual([null]);
});
