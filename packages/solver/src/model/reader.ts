import type { CaseReader } from './case-file.js';
import { network } from './network.js';
import { readRow } from './case.js';
import { caseIssues } from './readiness.js';
import { monitoredOutputs, monitorsOf } from './monitors.js';

export const caseReader = {
  network, readRow,
  caseIssues, monitoredOutputs, monitors: monitorsOf,
} satisfies CaseReader;
