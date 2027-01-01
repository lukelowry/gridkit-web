import { Data } from 'latkit';
import { calls, type SolverOutput } from 'solver';
import type { Recordable } from './quantities.js';

/** The dataset and table that hold IDA's steps: one row, with a frame where each step starts. */
export const stepsName = 'ida', stepsTable = 'Step';
const scope = 'IDA';

/** One of GridKit's values of each step IDA took. */
export interface StepOutput extends Recordable {
  /** GridKit's name for it. */
  readonly column: string;
  /** Whether GridKit adds it up over the solve, so that a step's own is what it added. */
  readonly counted: boolean;
}
const stepOutput = (output: string, unit: string, label: string, column: string, counted = false): StepOutput =>
  ({ key: JSON.stringify([scope, output, unit]), label, scope, output, unit, column, counted });
export const stepOutputs: readonly StepOutput[] = [
  stepOutput('Step', 's', 'Step size', 'step'),
  stepOutput('Order', '', 'Method order', 'order'),
  stepOutput('Nonlinear iterations', '', 'Nonlinear iterations in the step', 'nonlinear_iterations', true),
  stepOutput('Error test failures', '', 'Error test failures in the step', 'error_test_failures', true),
  stepOutput('Jacobian evaluations', '', 'Jacobian evaluations in the step', 'jacobian_evals', true),
];
export const isStep = (output: Recordable): output is StepOutput => 'column' in output;

/**
 * IDA's steps as views draw them: each value from where its step starts until the next does, and the last through where its step ends.
 * A step starts no earlier than the one before it, though it can end later than the next starts: IDA steps past an event.
 */
export function stepsOf(solve: SolverOutput): Data {
  const data = new Data(stepsName).axis('Time', 's').replace(stepsTable, [scope]), { t, call, flag, step } = solve;
  // A negative flag is a step that failed.
  const taken = Array.from(t!.keys()).filter(row => call![row] === calls.solve && flag![row]! >= 0), last = taken.at(-1);
  if (last === undefined) return data;
  const each = (value: (row: number) => number, end = value(last)) => Float64Array.from([...taken.map(value), end]);
  return data.append(stepsTable, each(row => t![row]! - step![row]!, t![last]), Object.fromEntries(stepOutputs.map(({ column, counted }) => {
    const values = solve[column]!;
    return [column, each(row => counted ? values[row]! - values[row - 1]! : values[row]!)];
  })));
}
