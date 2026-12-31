import { caseStem, inputs } from './filenames.js';
import type { SolverFile, StudyFiles } from './solver-file.js';

/** A setting or event of a solver file that GridKit could not read. */
export interface StudyIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export interface SolverField {
  readonly key: string;
  readonly label: string;
  readonly unit: string;
  readonly group: 'Run' | 'Results' | 'Integration';
  readonly min?: number;
  readonly max?: number;
  /** The value must be above `min`, not at it. */
  readonly above?: true;
  readonly step: 'any' | '1';
}

export const solverFields: readonly SolverField[] = [
  { key: 'tmax', label: 'Duration', unit: 's', group: 'Run', min: 0, above: true, step: 'any' },
  { key: 'dt_monitor', label: 'Output interval', unit: 's', group: 'Results', min: 0, above: true, step: 'any' },
  { key: 'rel_tol', label: 'Relative tolerance', unit: '', group: 'Integration', min: 0, above: true, step: 'any' },
  { key: 'abs_tol', label: 'Absolute tolerance', unit: '', group: 'Integration', min: 0, above: true, step: 'any' },
  { key: 'dt_fixed', label: 'Integration step', unit: 's', group: 'Integration', min: 0, step: 'any' },
  { key: 'max_steps', label: 'Maximum steps', unit: '', group: 'Integration', step: '1' },
  { key: 'max_order', label: 'Maximum order', unit: '', group: 'Integration', min: 1, max: 5, step: '1' },
];

/** The solver file a case starts with. */
export function defaultStudy({ case: caseFile, state: stateFile, partition: partitionFile }: StudyFiles = {}): SolverFile {
  return {
    tmax: 10, dt_monitor: 0.01, rel_tol: 1e-3, abs_tol: 1e-5, dt_fixed: 0,
    max_steps: -1, max_order: 5, events: [],
    ...(caseFile && { [inputs.case]: caseFile, output_file: `${caseStem(caseFile)}.results.csv`, output_format: 'csv' }),
    ...(stateFile && { [inputs.state]: stateFile }),
    ...(partitionFile && { [inputs.partition]: partitionFile }),
  };
}

const positive = (value: unknown) => typeof value === 'number' && value > 0 ? value : undefined;
export const durationOf = (file: SolverFile) => positive(file.tmax);
/** The time between recorded rows. */
export const intervalOf = (file: SolverFile) => positive(file.dt_monitor);

/** What GridKit cannot read of the settings: a run needs `tmax`, and every setting it is given must be of its own kind. */
export function settingsIssues(study: SolverFile): StudyIssue[] {
  const issues: StudyIssue[] = [];
  for (const { key, min = -Infinity, max = Infinity, above, step } of solverFields) {
    const value = study[key], add = (message: string) => issues.push({ path: [key], message });
    if (value === undefined) { if (key === 'tmax') add('Enter a duration.'); }
    else if (typeof value !== 'number') add('Enter a number.');
    else if (above && value <= min) add('Use a positive value.');
    else if (step === '1' && !Number.isInteger(value)) add('Use a whole number.');
    else if (value < min || value > max) add(max === Infinity ? `Use ${min} or more.` : `Use a value from ${min} to ${max}.`);
  }
  if (typeof study.dt_fixed === 'number' && study.dt_fixed > 0 && typeof study.max_order === 'number' && study.max_order > 2)
    issues.push({ path: ['max_order'], message: 'Fixed stepping supports a maximum order of 2 in this engine.' });
  return issues;
}

const labels: Readonly<Record<string, string>> = {
  ...Object.fromEntries(solverFields.map(({ key, label }) => [key, label])),
  target: 'Target', time: 'Time', R: 'Resistance', X: 'Reactance', impedance: 'Impedance',
};
export function issueLabel({ path, message }: StudyIssue): string {
  const field = String(path.at(-1) ?? 'Settings');
  return `${path[0] === 'events' ? `Event ${Number(path[1]) + 1}, ` : ''}${labels[field] ?? field}: ${message}`;
}
