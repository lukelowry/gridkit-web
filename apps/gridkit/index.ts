import type { SolverApplication } from 'solver';
import { network } from './src/network.js';
import { readCase, readRow } from './src/case.js';
import { parsePartition } from './src/partition.js';
import { parseState, stateIssues, offlineDevices } from './src/state.js';
import { caseReadiness } from './src/readiness.js';
import { monitoredOutputs } from './src/recording.js';
import { compile } from './src/compile.js';
import { eventActions, initialization, issueLabel, solverFields } from './src/fields.js';
import { parseSolverFile, placeFiles } from './src/solver-file.js';
import {
  actionTime, defaultStudy, editableEvent, eventFor, faultable, studyIssues, studyTargets,
  switchable, withEvent, withOnlyEvent,
} from './src/study.js';

export const application: SolverApplication = {
  async connect(config, base, signal) {
    if (config.kind === 'service') {
      const url = new URL(config.base, base);
      const { connect } = await import('./src/http/index.js');
      return connect({ base: url.href }, signal);
    }
    const { connect } = await import('./src/wasm/index.js');
    return connect({ module: new URL(config.module, base).href }, signal);
  },

  network, readCase, readRow, parsePartition, parseState, stateIssues, offlineDevices, caseReadiness, monitoredOutputs, compile,
  inputs: { case: 'system_model_file', state: 'state_file', partition: 'partition_file' },
  fields: solverFields, initialization, actions: eventActions,
  targetKeys: { bus: 'bus', branch: 'device' },
  schedule: 'events',
  duration: study => typeof study.tmax === 'number' && study.tmax > 0 ? study.tmax : undefined,
  defaultStudy, parseSolverFile, placeFiles, studyTargets, studyIssues, issueLabel,
  editableEvent, actionTime, eventFor, withEvent, withOnlyEvent, switchable,
  quickAction: row => faultable(row) ? 'fault_on' : switchable(row) ? 'out_of_service' : null,
  targetOf(event, targets) {
    if (!editableEvent(event)) return;
    return ('bus' in event ? targets.buses.get(event.bus) : targets.branches.get(event.device))?.ref.id;
  },
  switching(event) {
    if (!editableEvent(event) || !('device' in event)) return null;
    return { device: event.device, online: event.type === 'in_service' };
  },
};
