import type { CaseReader } from './case-file.js';
import { network } from './network.js';
import { readCase, readRow } from './case.js';
import { parsePartition } from './partition.js';
import { parseState, stateIssues, offlineDevices } from './state.js';
import { caseIssues } from './readiness.js';
import { monitoredOutputs } from './recording.js';
import { compile } from './compile.js';

export const caseReader = {
  network, readCase, readRow,
  state: { parse: parseState, issues: stateIssues, offlineDevices },
  parsePartition, caseIssues, monitoredOutputs, compile,
} satisfies CaseReader;
