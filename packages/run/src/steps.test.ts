import { loadTestLatkit } from 'solver/test/latkit.ts';
import { solverOutput } from 'solver/test/solver.ts';
import { beforeAll, expect, it } from 'vitest';
import { isStep, stepOutputs, stepsOf, stepsTable } from './steps.js';

beforeAll(loadTestLatkit);
const [size, order, iterations] = stepOutputs as [typeof stepOutputs[number], typeof stepOutputs[number], typeof stepOutputs[number]];
/** A solve whose second step ends past the event at 1 s, where IDA starts again, and whose fifth fails. */
const solved = solverOutput({ call: 0 }, { call: 1, step: 1e-4, nonlinear_iterations: 3 }, { call: 2, t: 0.5, step: 0.5, order: 1, nonlinear_iterations: 5 }, { call: 2, t: 1.5, step: 1, order: 2, nonlinear_iterations: 6 },
  { call: 0, t: 1, nonlinear_iterations: 6 }, { call: 1, t: 1, step: 1e-4, nonlinear_iterations: 8 }, { call: 2, t: 1.25, step: 0.25, order: 1, nonlinear_iterations: 11 }, { call: 2, t: 1.75, step: 0.5, order: 1, nonlinear_iterations: 12 },
  { call: 2, flag: -4, t: 1.75, step: 0.5, order: 1, nonlinear_iterations: 20 });

it('names each output by what a menu calls it, apart from the outputs of a case', () => {
  expect(stepOutputs.map(({ scope, output, unit }) => [scope, output, unit])).toEqual([['IDA', 'Step', 's'], ['IDA', 'Order', ''],
    ['IDA', 'Nonlinear iterations', ''], ['IDA', 'Error test failures', ''], ['IDA', 'Jacobian evaluations', '']]);
  expect(new Set(stepOutputs.map(({ key }) => key)).size).toBe(stepOutputs.length);
  expect([isStep(size), isStep({ key: '', label: '', scope: 'Bus', output: 'Vm', unit: 'p.u.' })]).toEqual([true, false]);
});

it('holds each value from where its step starts until the next does, and the last through where its step ends', () => {
  const data = stepsOf(solved), read = (column: string, time: number) => data.get(stepsTable, 'IDA', column, { at: time });
  expect([0, 0.4, 0.5, 0.99, 1, 1.2, 1.25, 1.75, 2].map(time => read(size.column, time))).toEqual([0.5, 0.5, 1, 1, 0.25, 0.25, 0.5, 0.5, 0.5]);
  expect(read(order.column, 0.7)).toBe(2);
  // What GridKit adds up is each step's own: initial conditions take some of it too.
  expect([0, 0.5, 1, 1.25].map(time => read(iterations.column, time))).toEqual([2, 1, 3, 1]);
  expect(data.describe()).toMatchObject({ axis: ['Time', 's'], span: [0, 1.75] });
  data.destroy();
});

it('holds nothing of a solve that took no step', () => {
  const none = stepsOf(solverOutput({ call: 0 }, { call: 1, flag: -4 }));
  expect(none.get(stepsTable, 'IDA', size.column, { at: 0 })).toBeNull();
  none.destroy();
});
