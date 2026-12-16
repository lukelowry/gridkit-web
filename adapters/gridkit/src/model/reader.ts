import type { CaseReader } from 'solver';
import { network } from './network.js';
import { readCase, readRow } from './case.js';
import { parsePartition } from './partition.js';
import { parseState, stateIssues, offlineDevices } from './state.js';
import { caseIssues } from './readiness.js';
import { monitoredOutputs } from './recording.js';
import { compile } from './compile.js';

export class GridKitCaseReader implements CaseReader {
  readonly network = network;
  readCase = readCase;
  readRow = readRow;
  parseState = parseState;
  stateIssues = stateIssues;
  offlineDevices = offlineDevices;
  parsePartition = parsePartition;
  caseIssues = caseIssues;
  monitoredOutputs = monitoredOutputs;
  compile = compile;
}
