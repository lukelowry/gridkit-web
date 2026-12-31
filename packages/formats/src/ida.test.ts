import { expect, it } from 'vitest';
import { readIdaDiagnostics } from './ida.js';

const stats = (steps: number) => ({ integrator: { steps, residual_evals: steps + 1 }, linear_solver: { last_flag: 0, last_flag_name: 'IDALS_SUCCESS' } });
/** A segment as GridKit writes one: its steps end at `ends`, each as long as `sizes` says. */
const segment = (segment_index: number, ends: readonly number[], sizes: readonly (number | null)[] = ends.map(() => 0.1)) => ({
  segment_index, start_time: segment_index, end_time: segment_index + 1, reached_time: ends.at(-1) ?? segment_index, output_steps: ends.length,
  flag: { code: 0, name: 'IDA_SUCCESS' }, initialization: stats(0), stats: stats(ends.length),
  steps: ends.map((step_end_time, i) => ({ counter_delta: { integrator: { steps: 1, residual_evals: i + 1 } }, last_step: sizes[i], step_end_time })),
});
const written = (...segments: ReturnType<typeof segment>[]) => ({
  sundials: { version: '7.9.0', logging_level: 2 }, configuration: { rel_tol: 1e-3, consistent_ic_type: 'ya_ydp' }, completed: true, elapsed_seconds: 0.5,
  summary: stats(3), including_initialization: stats(3), segment_count: segments.length, segments,
});

it('reads what GridKit says of a solve as it writes it, and every segment\'s steps as columns in the order taken', () => {
  const file = written(segment(0, [0.1, 0.2]), segment(1, [1.5])), { steps, segments, ...solve } = readIdaDiagnostics(JSON.stringify(file));
  const { segment_count: _, segments: given, ...said } = file;
  expect(solve).toEqual(said);
  expect(segments).toEqual(given.map(({ steps: _, ...segment }) => segment));
  expect(steps).toEqual({
    'counter_delta.integrator.steps': Float64Array.of(1, 1, 1), 'counter_delta.integrator.residual_evals': Float64Array.of(1, 2, 1),
    last_step: Float64Array.of(0.1, 0.1, 0.1), step_end_time: Float64Array.of(0.1, 0.2, 1.5),
  });
});

it('reads a number GridKit could not write as NaN, and no columns of a solve that took no step', () => {
  expect(readIdaDiagnostics(JSON.stringify(written(segment(0, [0.1, 0.2], [0.1, null])))).steps.last_step).toEqual(Float64Array.of(0.1, NaN));
  expect(readIdaDiagnostics(JSON.stringify(written(segment(0, [])))).steps).toEqual({});
});
