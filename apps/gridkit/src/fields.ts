import type { Action, Field, StudyIssue } from 'solver';
import type { EventType } from './study.js';

export const solverFields = [
  { key: 'tmax', label: 'Duration', unit: 's', group: '', min: 0, step: 'any' },
  { key: 'dt_monitor', label: 'Output interval', unit: 's', group: '', min: 0, step: 'any' },
  { key: 'rel_tol', label: 'Relative tolerance', unit: '', group: 'Integration', min: 0, step: 'any' },
  { key: 'abs_tol', label: 'Absolute tolerance', unit: '', group: 'Integration', min: 0, step: 'any' },
  { key: 'dt_fixed', label: 'Integration step', unit: 's', group: 'Integration', min: 0, step: 'any' },
  { key: 'max_steps', label: 'Maximum steps', unit: '', group: 'Integration', min: undefined, step: '1' },
  { key: 'max_order', label: 'Maximum order', unit: '', group: 'Integration', min: 1, max: 5, step: '1' },
] as const satisfies readonly Field[];
export const initialization = { key: 'consistent_ic_type', label: 'Initialization', options: ['ya_ydp', 'y'] } as const;
export const eventActions = {
  fault_on: { label: 'Fault bus', icon: 'fault', target: 'bus', add: 'Add bus fault', command: 'Simulate fault',
    fields: [{ key: 'R', label: 'resistance', unit: 'p.u.', issue: 'impedance' },
      { key: 'X', label: 'reactance', unit: 'p.u.', issue: 'impedance' }] },
  fault_off: { label: 'Clear fault', icon: 'undo', target: 'bus' },
  out_of_service: { label: 'Open line', icon: 'line-open', target: 'branch', add: 'Add line opening', command: 'Simulate line opening' },
  in_service: { label: 'Close line', icon: 'line-close', target: 'branch', add: 'Add line closing' },
} as const satisfies Record<EventType, Action>;
const fieldLabels: Record<string, string> = Object.fromEntries([
  ...solverFields.map(field => [field.key, field.label]), [initialization.key, initialization.label],
  ['bus', 'Bus'], ['device', 'Line'], ['time', 'Time'], ['R', 'Resistance'], ['X', 'Reactance'], ['impedance', 'Impedance'],
]);
export function issueLabel(issue: StudyIssue): string {
  const field = String(issue.path.at(-1) ?? 'Settings');
  return `${issue.path[0] === 'events' ? `Event ${Number(issue.path[1]) + 1}, ` : ''}${fieldLabels[field] ?? field}: ${issue.message}`;
}
