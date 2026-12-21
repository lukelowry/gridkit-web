import type { CaseDocument, ElementRecord } from '../document.js';
import { eventActions, initialization, issueLabel, solverFields } from './fields.js';
import { placeFiles, type NamedFile, type ReadInput, type SolverFile, type StudyFiles } from '../solver-file.js';
import { branch } from '../connections.js';
import { caseStem, inputs } from '../filenames.js';
import { record } from '../fields.js';

export interface StudyIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export interface StudyTargets {
  buses: ReadonlyMap<number, string>;
  branches: ReadonlyMap<string, string>;
}

export interface Field {
  key: string;
  label: string;
  unit: string;
  group: 'Integration' | 'Monitors';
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

interface Study {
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

interface Schedule {
  readonly actions: Readonly<Record<string, Action>>;
  error(file: SolverFile): string;
  edit(file: SolverFile, change: EventEdit): SolverFile;
  targets(document: CaseDocument): StudyTargets;
  check(file: SolverFile, targets: StudyTargets): { issues: StudyIssue[]; selected: (string | undefined)[] };
  quickAction(row: ElementRecord): string | null;
  add(file: SolverFile, type: string, row: ElementRecord, mode: 'insert' | 'replace'): { file: SolverFile; index: number };
}

type SimulationEvent =
  | { type: 'fault_on'; time: number; bus: number; R: number; X: number }
  | { type: 'fault_off'; time: number; bus: number }
  | { type: 'in_service' | 'out_of_service'; time: number; device: string };
export type EventType = SimulationEvent['type'];

export function defaultStudy({ case: caseFile, state: stateFile, partition: partitionFile }: StudyFiles = {}): SolverFile {
  return {
    tmax: 10, dt_monitor: 0.01, rel_tol: 1e-3, abs_tol: 1e-5, dt_fixed: 0,
    max_steps: -1, max_order: 5, consistent_ic_type: 'ya_ydp', events: [],
    ...(caseFile && { [inputs.case]: caseFile, output_file: `${caseStem(caseFile)}.results.csv`, output_format: 'csv' }),
    ...(stateFile && { [inputs.state]: stateFile }),
    ...(partitionFile && { [inputs.partition]: partitionFile }),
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
  const { buses, devices } = document.layout.keys;
  function ids<T extends number | string>(keys: typeof buses, kind: string) {
    const map = new Map<T, string>();
    for (const i of keys.classes.get(kind) ?? []) map.set(keys.nativeIds[i] as T, keys.ids[i]!);
    return map;
  }
  return { buses: ids<number>(buses, 'Bus'), branches: ids<string>(devices, branch.target.class) };
}

const positive: ReadonlySet<string> = new Set(['tmax', 'dt_monitor', 'rel_tol', 'abs_tol']);

/** What GridKit cannot read of the settings: a run needs `tmax`, and every setting it is given must be of its own kind. */
export function studyIssues(study: SolverFile): StudyIssue[] {
  const issues: StudyIssue[] = [];
  for (const { key, min = -Infinity, max = Infinity, step } of solverFields as readonly Field[]) {
    const value = study[key], add = (message: string) => issues.push({ path: [key], message });
    if (value === undefined) { if (key === 'tmax') add('Enter a duration.'); }
    else if (typeof value !== 'number') add('Enter a number.');
    else if (positive.has(key) && value <= 0) add('Use a positive value.');
    else if (step === '1' && !Number.isInteger(value)) add('Use a whole number.');
    else if (value < min || value > max) add(max === Infinity ? `Use ${min} or more.` : `Use a value from ${min} to ${max}.`);
  }
  const initial = study[initialization.key];
  if (initial !== undefined && typeof initial !== 'string')
    issues.push({ path: [initialization.key], message: `Use ${initialization.options.join(' or ')}.` });
  if (typeof study.dt_fixed === 'number' && study.dt_fixed > 0 && typeof study.max_order === 'number' && study.max_order > 2)
    issues.push({ path: ['max_order'], message: 'Fixed stepping supports a maximum order of 2 in this engine.' });
  return issues;
}

/**
 * What GridKit cannot read of the events this file format's actions give, and the element each acts on: an event needs a time
 * and its target, and a fault its impedance. An event of another type is the solver's to read.
 */
export function checkEvents(study: SolverFile, targets: StudyTargets) {
  const issues: StudyIssue[] = [];
  const events = eventsOf(study), selected = new Array<string | undefined>(events.length);
  let previous = 0;
  for (const [index, value] of events.entries()) {
    const add = (field: string, message: string) => issues.push({ path: ['events', index, field], message });
    const event = record(value) ?? {};
    if (typeof event.type !== 'string' || !Object.hasOwn(eventActions, event.type)) continue;
    const type = event.type as EventType;
    if (typeof event.time !== 'number') add('time', 'Enter a time.');
    else {
      if (event.time < previous) add('time', 'Events must be ordered by time.');
      if (typeof study.tmax === 'number' && event.time > study.tmax) add('time', 'Time exceeds the simulation duration.');
      previous = event.time;
    }
    const bus = eventActions[type].target === 'bus';
    const target = bus ? targets.buses.get(event.bus as number) : targets.branches.get(event.device as string);
    selected[index] = target;
    if (!target) add('target', bus ? 'Choose an existing bus that supports faults.' : 'Choose an existing line.');
    if (type !== 'fault_on') continue;
    for (const { key } of eventActions.fault_on.fields) if (typeof event[key] !== 'number') add(key, 'Enter a number.');
    if (event.R === 0 && event.X === 0) add('impedance', 'Resistance and reactance cannot both be zero.');
  }
  return { issues, selected };
}

function eventFor(type: EventType, time: number, row?: ElementRecord): SimulationEvent {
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
  if (study.events !== undefined && !Array.isArray(study.events)) throw new Error('The solver file requires an array of events.');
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
    return Array.isArray(file.events) ? '' : 'Set "events" to an array in the solver file. Use [] for no events.';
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
