import type { NamedFile, SolverFile } from '../solver.js';
import type { CaseDocument, ElementRecord } from '../model/document.js';
import { eventActions, initialization, issueLabel, solverFields } from './fields.js';
import { placeFiles } from './files.js';
import { branch } from '../model/connections.js';
import { caseStem } from '../model/case-file.js';
import { record } from '../model/fields.js';

export type InputKind = 'case' | 'state' | 'partition';
export type StudyFiles = Partial<Record<InputKind, string | null | undefined>>;
export type ReadInput = (kind: InputKind | 'other', reference: string) => Promise<NamedFile>;

export interface StudyIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export interface StudyTargets {
  buses: ReadonlyMap<number, ElementRecord<'buses'>>;
  branches: ReadonlyMap<string, ElementRecord<'devices'>>;
}

export interface Field {
  key: string;
  label: string;
  unit: string;
  group: string;
  min?: number | undefined;
  max?: number;
  step: string;
}

export interface Action {
  label: string;
  icon: 'fault' | 'undo' | 'line-open' | 'line-close' | 'solver';
  target: 'bus' | 'branch';
  add?: string;
  command?: string;
  fields?: readonly { key: string; label: string; unit: string; issue: string }[];
}

/** A native event. A label marks its time during playback, even for read-only events. */
export interface StudyEvent {
  readonly type: string;
  readonly label?: string;
  readonly time: number | undefined;
  readonly target: unknown;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly editable: boolean;
  readonly switching?: { readonly device: string; readonly online: boolean };
}

export type EventEdit =
  | { kind: 'field'; index: number; key: string; value: number | string | null | undefined }
  | { kind: 'action'; index: number; type: string; row: ElementRecord | undefined }
  | { kind: 'target'; index: number; row: ElementRecord }
  | { kind: 'remove'; index: number }
  | { kind: 'sort' };

export interface Study {
  readonly fields: readonly Field[];
  readonly initialization: { key: string; label: string; options: readonly string[] };
  readonly schedule: Schedule;
  create(inputs?: StudyFiles): SolverFile;
  prepare(file: SolverFile, read: ReadInput): Promise<{ settings: SolverFile; files: NamedFile[] }>;
  duration(file: SolverFile): number | undefined;
  interval(file: SolverFile): number | undefined;
  events(file: SolverFile): StudyEvent[];
  validate(file: SolverFile): StudyIssue[];
  issueLabel(issue: StudyIssue): string;
}

export interface Schedule {
  readonly actions: Readonly<Record<string, Action>>;
  error(file: SolverFile): string;
  edit(file: SolverFile, change: EventEdit): SolverFile;
  targets(document: CaseDocument): StudyTargets;
  check(file: SolverFile, targets: StudyTargets): { issues: StudyIssue[]; selected: (string | undefined)[] };
  quickAction(row: ElementRecord): string | null;
  add(file: SolverFile, type: string, row: ElementRecord, mode: 'insert' | 'replace'): { file: SolverFile; index: number };
}

export type SimulationEvent =
  | { type: 'fault_on'; time: number; bus: number; R: number; X: number }
  | { type: 'fault_off'; time: number; bus: number }
  | { type: 'in_service' | 'out_of_service'; time: number; device: string };
export type EventType = SimulationEvent['type'];

export function defaultStudy({ case: caseFile, state: stateFile, partition: partitionFile }: StudyFiles = {}): SolverFile {
  return {
    tmax: 10, dt_monitor: 0.01, rel_tol: 1e-3, abs_tol: 1e-5, dt_fixed: 0,
    max_steps: -1, max_order: 5, consistent_ic_type: 'ya_ydp', events: [],
    ...(caseFile && { system_model_file: caseFile, output_file: `${caseStem(caseFile)}.results.csv`, output_format: 'csv' }),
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
export function studyTargets(document: CaseDocument) {
  const buses = new Map<number, ElementRecord<'buses'>>(), branches = new Map<string, ElementRecord<'devices'>>();
  for (const row of document.rows('buses')) if (faultable(row)) buses.set(row.value.number, row);
  for (const row of document.rows('devices')) if (branch.matches(row)) branches.set(row.value.id, row);
  return { buses, branches };
}

export function studyIssues(study: SolverFile): StudyIssue[] {
  const issues: StudyIssue[] = [];
  for (const key of ['tmax', 'dt_monitor', 'rel_tol', 'abs_tol']) {
    const value = study[key];
    if (typeof value === 'number' && value <= 0) issues.push({ path: [key], message: 'Use a positive value.' });
  }
  if (typeof study.dt_fixed === 'number' && study.dt_fixed > 0 && typeof study.max_order === 'number' && study.max_order > 2)
    issues.push({ path: ['max_order'], message: 'Fixed stepping supports a maximum order of 2 in this engine.' });
  return issues;
}

export function checkEvents(study: SolverFile, targets: StudyTargets) {
  const issues: StudyIssue[] = [];
  const events = eventsOf(study), selected = new Array<string | undefined>(events.length);
  let previous = 0;
  for (const [index, event] of events.entries()) {
    if (!editableEvent(event)) continue;
    const add = (field: string, message: string) => issues.push({ path: ['events', index, field], message });
    if (event.time < previous) add('time', 'Events must be ordered by time.');
    if (typeof study.tmax === 'number' && event.time > study.tmax) add('time', 'Time exceeds the simulation duration.');
    const target = 'bus' in event ? targets.buses.get(event.bus) : targets.branches.get(event.device);
    selected[index] = target?.ref.id;
    if (!target) add('target', 'bus' in event ? 'Choose an existing bus that supports faults.' : 'Choose an existing line.');
    if (event.type === 'fault_on' && event.R === 0 && event.X === 0) add('impedance', 'Resistance and reactance cannot both be zero.');
    previous = event.time;
  }
  return { issues, selected };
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

function eventsOf(file: SolverFile): unknown[] {
  return Array.isArray(file.events) ? file.events : [];
}

const schedule: Schedule = {
  actions: eventActions,
  targets: studyTargets,
  check: checkEvents,

  quickAction(row: ElementRecord) {
    return faultable(row) ? 'fault_on' : branch.matches(row) ? 'out_of_service' : null;
  },

  error(file: SolverFile) {
    return Array.isArray(file.events) ? '' : 'Set "events" to an array in Solver JSON. Use [] for no events.';
  },

  add(file: SolverFile, type: EventType, row: ElementRecord, mode: 'insert' | 'replace') {
    if (mode === 'replace') return { file: withOnlyEvent(file, type, row), index: 0 };
    const next = withEvent(file, type, row), time = actionTime(file);
    const index = next.events.findLastIndex(event => editableEvent(event) && event.type === type && event.time === time);
    return { file: next, index };
  },

  edit(file: SolverFile, change: EventEdit): SolverFile {
    const events = eventsOf(file);
    switch (change.kind) {
      case 'remove': return { ...file, events: events.filter((_, i) => i !== change.index) };
      case 'sort': return events.every(editableEvent)
        ? { ...file, events: [...events].sort((a, b) => a.time - b.time) } : file;
    }
    const { index } = change;
    const current = record(events[index]);
    if (!current) return file;
    const next = { ...current };
    switch (change.kind) {
      case 'field':
        if (change.value == null || change.value === '') delete next[change.key];
        else next[change.key] = change.value;
        break;
      case 'target':
        if (change.row.ref.collection === 'buses') next.bus = change.row.value.number;
        else next.device = change.row.value.id;
        break;
      case 'action': {
        const replacement = eventFor(change.type as EventType, 0, change.row);
        for (const name of Object.keys(eventFor(current.type as EventType, 0))) if (!(name in replacement)) delete next[name];
        for (const [key, value] of Object.entries(replacement)) if (key !== 'time') next[key] = value;
        break;
      }
    }
    const copy = events.slice();
    copy[index] = next;
    return { ...file, events: copy };
  },
};

export const studyFormat: Study = {
  fields: solverFields,
  initialization,
  schedule,
  create: defaultStudy,
  prepare: placeFiles,
  validate: studyIssues,
  issueLabel,

  events(file: SolverFile): StudyEvent[] {
    return eventsOf(file).map(value => {
      const fields = record(value) ?? {};
      const type = typeof fields.type === 'string' ? fields.type : '';
      const time = typeof fields.time === 'number' ? fields.time : undefined;
      const target = Object.hasOwn(eventActions, type) && eventActions[type as EventType].target === 'bus'
        ? fields.bus : fields.device;
      const editable = editableEvent(value);
      return {
        type, time, fields, target, editable,
        ...editable && { label: eventActions[value.type].label },
        ...editable && 'device' in value && { switching: { device: value.device, online: value.type === 'in_service' } },
      };
    });
  },

  interval(file: SolverFile) {
    return typeof file.dt_monitor === 'number' && file.dt_monitor > 0 ? file.dt_monitor : undefined;
  },

  duration(file: SolverFile) {
    return typeof file.tmax === 'number' && file.tmax > 0 ? file.tmax : undefined;
  },
};
