import { record } from '../fields.js';
import type { CaseDocument, ElementRecord } from '../document.js';
import type { SolverFile } from './solver-file.js';

export type SimulationEvent =
  | { type: 'fault_on'; time: number; bus: number; R: number; X: number }
  | { type: 'fault_off'; time: number; bus: number }
  | { type: 'in_service' | 'out_of_service'; time: number; device: string };
export type EventType = SimulationEvent['type'];

export function defaultStudy(caseFile?: string, stateFile?: string, partitionFile?: string): SolverFile {
  const stem = caseFile?.replace(/\.case\.json$/, '');
  return {
    tmax: 10, dt_monitor: 0.01, rel_tol: 1e-3, abs_tol: 1e-5, dt_fixed: 0,
    max_steps: -1, max_order: 5, consistent_ic_type: 'ya_ydp', events: [],
    ...(caseFile && { system_model_file: caseFile, output_file: `${stem}.results.csv`, output_format: 'csv' }),
    ...(stateFile && { state_file: stateFile }),
    ...(partitionFile && { partition_file: partitionFile }),
  };
}

/** The event shapes for which the UI has controls and playback markers. */
export function editableEvent(value: unknown): value is SimulationEvent {
  const event = record(value);
  if (!event || typeof event.time !== 'number') return false;
  switch (event.type) {
    case 'fault_on': return typeof event.bus === 'number' && typeof event.R === 'number' && typeof event.X === 'number';
    case 'fault_off': return typeof event.bus === 'number';
    case 'in_service': case 'out_of_service': return typeof event.device === 'string';
    default: return false;
  }
}

export function actionTime(study: SolverFile) {
  const interval = typeof study.dt_fixed === 'number' && study.dt_fixed > 0 ? study.dt_fixed : study.dt_monitor;
  const time = Math.max(1, typeof interval === 'number' ? 2 * interval : 0);
  return typeof study.tmax === 'number' && study.tmax > 0 ? Math.min(time, study.tmax / 2) : time;
}
export const faultable = (row: ElementRecord) => row.ref.collection === 'buses' && row.value.class === 'Bus';
export const switchable = (row: ElementRecord) => row.ref.collection === 'devices' && row.value.class === 'Branch';
export interface StudyIssue { readonly path: readonly (string | number)[]; readonly message: string }
export function studyTargets(document: CaseDocument) {
  const buses = new Map<number, ElementRecord<'buses'>>(), branches = new Map<string, ElementRecord<'devices'>>();
  for (const row of document.rows('buses')) if (faultable(row)) buses.set(row.value.number, row);
  for (const row of document.rows('devices')) if (switchable(row)) branches.set(row.value.id, row);
  return { buses, branches };
}
export type StudyTargets = ReturnType<typeof studyTargets>;

export function studyIssues(study: SolverFile, targets?: StudyTargets): StudyIssue[] {
  const issues: StudyIssue[] = [];
  for (const key of ['tmax', 'dt_monitor', 'rel_tol', 'abs_tol']) {
    const value = study[key];
    if (typeof value === 'number' && value <= 0) issues.push({ path: [key], message: 'Use a positive value.' });
  }
  let previous = 0;
  for (const [index, event] of (Array.isArray(study.events) ? study.events : []).entries()) {
    if (!editableEvent(event)) continue;
    const add = (field: string, message: string) => issues.push({ path: ['events', index, field], message });
    if (event.time < previous) add('time', 'Events must be ordered by time.');
    if (typeof study.tmax === 'number' && event.time > study.tmax) add('time', 'Time exceeds the simulation duration.');
    if ((event.type === 'fault_on' || event.type === 'fault_off') && targets && !targets.buses.has(event.bus)) add('bus', 'Choose an existing bus that supports faults.');
    if ((event.type === 'in_service' || event.type === 'out_of_service') && targets && !targets.branches.has(event.device)) add('device', 'Choose an existing line.');
    if (event.type === 'fault_on' && event.R === 0 && event.X === 0) add('impedance', 'Resistance and reactance cannot both be zero.');
    previous = event.time;
  }
  if (typeof study.dt_fixed === 'number' && study.dt_fixed > 0 && typeof study.max_order === 'number' && study.max_order > 2)
    issues.push({ path: ['max_order'], message: 'Fixed stepping supports a maximum order of 2 in this engine.' });
  return issues;
}
export function eventFor(type: EventType, time: number, row?: ElementRecord): SimulationEvent {
  if (type === 'fault_on') return { type, time, bus: Number(row?.value.number ?? 0), R: 0, X: 0.01 };
  if (type === 'fault_off') return { type, time, bus: Number(row?.value.number ?? 0) };
  return { type, time, device: String(row?.value.id ?? '') };
}


/** The events of `type` at `row`, at the study's action time: a fault clears 0.15 s later, or as the run ends. */
function actionEvents(study: SolverFile, type: EventType, row: ElementRecord): SimulationEvent[] {
  const time = actionTime(study), events = [eventFor(type, time, row)];
  if (type === 'fault_on') events.push(eventFor('fault_off', Math.min(typeof study.tmax === 'number' ? study.tmax : Infinity, time + 0.15), row));
  return events;
}

/** Insert the new actions without moving or rewriting existing events. */
export function withEvent(study: SolverFile, type: EventType, row: ElementRecord) {
  if (study.events !== undefined && !Array.isArray(study.events)) throw new Error('Edit this event schedule in Solver JSON.');
  const events: unknown[] = [...study.events ?? []];
  for (const event of actionEvents(study, type, row)) {
    const index = events.findIndex(value => {
      const at = record(value)?.time;
      return typeof at === 'number' && at > event.time;
    });
    events.splice(index < 0 ? events.length : index, 0, event);
  }
  return { ...study, events };
}

/** `study` with `type` at `row` as its only events: whatever it scheduled before is dropped, so actions never pile up. */
export function withOnlyEvent(study: SolverFile, type: EventType, row: ElementRecord) {
  return { ...study, events: actionEvents(study, type, row) };
}
