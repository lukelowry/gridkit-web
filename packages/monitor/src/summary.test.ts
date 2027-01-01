import { solverOutput } from 'solver/test/solver.ts';
import { expect, it } from 'vitest';
import { solveSummary, type Part } from './summary.js';

/** What GridKit's counters and timers hold `wall` seconds in: each call of IDA's takes half of them. */
const at = (wall_seconds: number, calls: number) => ({ wall_seconds, residual_calls: calls, residual_evals: calls, residual_seconds: wall_seconds / 2, jacobian_calls: 2, jacobian_evals: 2 });
const first = [{ call: 0 }, { call: 1, ...at(0.2, 8) }, { call: 2, t: 0.5, step: 0.5, steps: 1, ...at(0.5, 900) }, { call: 2, t: 1.25, step: 0.75, steps: 40, error_test_failures: 3, ...at(0.8, 1508) }];
/** It starts again at an event its last step passed. */
const second = [{ call: 0, t: 1, steps: 40, error_test_failures: 3, ...at(0.81, 1508) }, { call: 1, t: 1, steps: 40, error_test_failures: 3, ...at(0.9, 1516) },
  { call: 2, t: 2, step: 1, steps: 300, error_test_failures: 5, ...at(1, 3000) }];
const lines = (parts: readonly Part[]) => parts.map(({ name, within, count, time, percent }) => [(within ? '  ' : '') + name, count, time, percent]);

it('says where the time of a solve went, what became of its steps, and what each interval from one event to the next took', () => {
  const { timing, steps, intervals, ...rest } = solveSummary(solverOutput(...first, ...second), 2);
  expect(rest).toEqual({ unit: 'ms', total: '1,000.0', failure: '' });
  // The parts of a phase, with what IDA did outside them, add up to it.
  expect(lines(timing)).toEqual([
    ['Initialization', '', '290.0', '29%'], ['  Residual', '16', '145.0', '15%'], ['  Jacobian', '2', '0.0', '0%'], ['  Linear setup', '0', '0.0', '0%'], ['  Linear solve', '0', '0.0', '0%'], ['  Other', '', '145.0', '15%'],
    ['Integration', '', '700.0', '70%'], ['  Residual', '2,984', '350.0', '35%'], ['  Jacobian', '0', '0.0', '0%'], ['  Linear setup', '0', '0.0', '0%'], ['  Linear solve', '0', '0.0', '0%'], ['  Other', '', '350.0', '35%'],
    ['Events', '', '10.0', '1%'],
  ]);
  expect(lines(steps)).toEqual([['Accepted', '300', '', '98%'], ['Error test failures', '5', '', '2%'], ['Step solve failures', '0', '', '0%']]);
  expect(lines(intervals)).toEqual([['0–1', '40', '800.0', '80%'], ['1–2', '260', '200.0', '20%']]);
  expect(intervals.map(({ from }) => from)).toEqual([0, 1]);
});

it('reads a long solve in seconds, and one without events as one interval', () => {
  const { unit, total, timing, intervals } = solveSummary(solverOutput({ call: 0 }, { call: 2, t: 1, wall_seconds: 40 }), 1);
  expect([unit, total, intervals, timing.at(-1)!.name]).toEqual(['s', '40.00', [], 'Other']);
});

it('says none or all of a share only where it is, and no time where timers hold more than their phase', () => {
  const { timing, steps } = solveSummary(solverOutput({ call: 0 }, { call: 1 }, { call: 2, t: 1, steps: 999, error_test_failures: 1, wall_seconds: 1, residual_seconds: 1.001 }), 1);
  expect(steps.map(({ percent }) => percent)).toEqual(['>99%', '<1%', '0%']);
  expect(lines(timing).at(-1)).toEqual(['  Other', '', '0.0', '0%']);
});

it('parts a solve once where events happen together, and not where one begins or ends it', () => {
  const rows = [0, 1, 1, 2].flatMap((time, i) => [{ call: 0, t: time, steps: i }, { call: 1, t: time, steps: i }, { call: 2, t: [0.5, 1, 1.5, 2][i]!, steps: i + 1 }]);
  expect(solveSummary(solverOutput(...rows), 2).intervals.map(({ name, count }) => [name, count])).toEqual([['0–1', '1'], ['1–2', '3']]);
  // The last step can pass the end.
  expect(solveSummary(solverOutput(...first, ...second), 1.5).intervals.map(({ name }) => name)).toEqual(['0–1', '1–1.5']);
});

it('says how IDA failed, and ends where it did', () => {
  const failed = { ...second[2]!, flag: -4, t: 1.5 }, { intervals, failure } = solveSummary(solverOutput(...first, ...second.slice(0, 2), failed), 10);
  expect([intervals.map(({ name }) => name), failure]).toEqual([['0–1', '1–1.5'], 'IDA_CONV_FAIL']);
  // It can fail before it takes any time or step.
  const none = solveSummary(solverOutput({ call: 0 }, { call: 1, flag: -99 }), 10);
  expect([none.failure, none.intervals, none.steps.map(({ percent }) => percent)]).toEqual(['-99', [], ['0%', '0%', '0%']]);
});
