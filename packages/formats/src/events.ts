import type { CaseDocument } from './document.js';
import { identifierOf, matches, type ElementRecord, type ElementTarget } from './elements.js';
import { record } from './json.js';
import { branch } from './network.js';
import type { StudyIssue } from './settings.js';
import type { SolverFile } from './solver-file.js';

/** The elements an event acts on, and the key it names one by. */
export interface EventTarget {
  readonly key: string;
  readonly of: ElementTarget;
  readonly label: string;
  readonly plural: string;
  readonly missing: string;
}
const bus: EventTarget = { key: 'bus', of: { collection: 'buses', class: 'Bus' }, label: 'Bus', plural: 'Buses',
  missing: 'Choose an existing bus that supports faults.' };
const line: EventTarget = { key: 'device', of: branch.target, label: 'Line', plural: 'Lines', missing: 'Choose an existing line.' };

export interface EventType {
  readonly label: string;
  readonly icon: 'fault' | 'undo' | 'line-open' | 'line-close';
  readonly on: EventTarget;
  /** How a menu offers to add it to the solver file. */
  readonly add?: string;
  /** How an element's own menu offers to simulate it alone. */
  readonly command?: string;
  /** Its numbers, and the issue that concerns them all. */
  readonly fields?: readonly { readonly key: string; readonly label: string; readonly unit: string; readonly initial: number }[];
  readonly issue?: string;
  /** Whether it leaves its device in service, for one that switches it. */
  readonly online?: boolean;
  /** The event that ends it, and how much later it is scheduled. */
  readonly ends?: { readonly type: string; readonly after: number };
}
/** The events the UI has controls and playback markers for. The solver reads any other. */
export const eventTypes: Readonly<Record<string, EventType>> = {
  fault_on: { label: 'Fault bus', icon: 'fault', on: bus, add: 'Add bus fault', command: 'Simulate fault', issue: 'impedance',
    fields: [{ key: 'R', label: 'resistance', unit: 'p.u.', initial: 0 }, { key: 'X', label: 'reactance', unit: 'p.u.', initial: 0.01 }],
    ends: { type: 'fault_off', after: 0.15 } },
  fault_off: { label: 'Clear fault', icon: 'undo', on: bus },
  out_of_service: { label: 'Open line', icon: 'line-open', on: line, add: 'Add line opening', command: 'Simulate line opening', online: false },
  in_service: { label: 'Close line', icon: 'line-close', on: line, add: 'Add line closing', online: true },
};
const typeOf = (event: Readonly<Record<string, unknown>> | undefined) =>
  typeof event?.type === 'string' && Object.hasOwn(eventTypes, event.type) ? eventTypes[event.type] : undefined;
/** What an element's own menu simulates. */
export const commandFor = (row: ElementRecord) =>
  Object.entries(eventTypes).find(([, type]) => type.command && matches(type.on.of, row))?.[0];

/** An event of a solver file. A label marks its time during playback, even for one that cannot be edited here. */
export interface StudyEvent {
  readonly type: string;
  readonly time: number | undefined;
  readonly fields: Readonly<Record<string, unknown>>;
  /** What it names its element by. */
  readonly target: unknown;
  readonly editable: boolean;
  readonly label?: string;
  readonly online?: boolean;
}
const listed = (file: SolverFile): readonly unknown[] => Array.isArray(file.events) ? file.events : [];

export const eventsOf = (file: SolverFile): StudyEvent[] => listed(file).map(value => {
  const fields = record(value) ?? {}, type = typeOf(fields), target = fields[type?.on.key ?? line.key];
  const editable = !!type && typeof fields.time === 'number' && typeof target === (type.on === bus ? 'number' : 'string')
    && (type.fields ?? []).every(({ key }) => typeof fields[key] === 'number');
  return { type: typeof fields.type === 'string' ? fields.type : '', time: typeof fields.time === 'number' ? fields.time : undefined,
    fields, target, editable, ...editable && { label: type.label, ...type.online !== undefined && { online: type.online } } };
});

export const eventsError = (file: SolverFile) =>
  Array.isArray(file.events) ? '' : 'Set "events" to an array in the solver file. Use [] for no events.';

/**
 * What GridKit cannot read of the events above, and the element each acts on: an event needs a time and its target, and a fault its
 * impedance.
 */
export function checkEvents(study: SolverFile, document: CaseDocument) {
  const events = listed(study), issues: StudyIssue[] = [], selected = new Array<string | undefined>(events.length);
  let previous = 0;
  for (const [index, value] of events.entries()) {
    const add = (field: string, message: string) => issues.push({ path: ['events', index, field], message });
    const event = record(value), type = typeOf(event);
    if (!event || !type) continue;
    if (typeof event.time !== 'number') add('time', 'Enter a time.');
    else {
      if (event.time < previous) add('time', 'Events must be ordered by time.');
      if (typeof study.tmax === 'number' && event.time > study.tmax) add('time', 'Time exceeds the simulation duration.');
      previous = event.time;
    }
    const { of, key, missing } = type.on, ref = document.find(of.collection, event[key] as string | number), row = ref && document.get(ref);
    if (row && matches(of, row)) selected[index] = row.ref.id;
    else add('target', missing);
    for (const field of type.fields ?? []) if (typeof event[field.key] !== 'number') add(field.key, 'Enter a number.');
    if (type.fields?.every(field => event[field.key] === 0)) add(type.issue!, 'Resistance and reactance cannot both be zero.');
  }
  return { issues, selected };
}

/** When a new event is scheduled: at 1 s, or two steps in where steps are longer, never past half the run. */
function actionTime(study: SolverFile) {
  const interval = typeof study.dt_fixed === 'number' && study.dt_fixed > 0 ? study.dt_fixed : study.dt_monitor;
  const time = Math.max(1, typeof interval === 'number' ? 2 * interval : 0);
  return typeof study.tmax === 'number' && study.tmax > 0 ? Math.min(time, study.tmax / 2) : time;
}
/** An event of `type` as the solver file writes it. */
function eventFor(name: string, row: ElementRecord | undefined) {
  const { on, fields = [] } = eventTypes[name]!;
  return { type: name, [on.key]: row ? identifierOf(on.of.collection, row.value) : on === bus ? 0 : '',
    ...Object.fromEntries(fields.map(({ key, initial }) => [key, initial])) };
}

/**
 * `study` with an event of `type` at `row`, and the event that ends it, inserted without moving any other or, to replace, as its only
 * events, so that actions never pile up. `index` is where the event is.
 */
export function withEvent(study: SolverFile, type: string, row: ElementRecord, mode: 'insert' | 'replace') {
  if (mode === 'insert' && study.events !== undefined && !Array.isArray(study.events)) throw new Error('The solver file requires an array of events.');
  const time = actionTime(study), { ends } = eventTypes[type]!, events = mode === 'insert' ? [...listed(study)] : [];
  function insert(name: string, time: number) {
    const later = events.findIndex(value => { const at = record(value)?.time; return typeof at === 'number' && at > time; });
    const index = later < 0 ? events.length : later, { type, ...rest } = eventFor(name, row);
    events.splice(index, 0, { type, time, ...rest });
    return index;
  }
  const index = insert(type, time);
  if (ends) insert(ends.type, Math.min(typeof study.tmax === 'number' ? study.tmax : Infinity, time + ends.after));
  return { file: { ...study, events }, index };
}

export type EventEdit =
  | { kind: 'field'; index: number; key: string; value: number | string | null | undefined }
  | { kind: 'type'; index: number; type: string; row: ElementRecord | undefined }
  | { kind: 'target'; index: number; row: ElementRecord }
  | { kind: 'remove'; index: number }
  | { kind: 'sort' };

export function editEvent(file: SolverFile, change: EventEdit): SolverFile {
  const events = [...listed(file)];
  if (change.kind === 'sort') {
    const times = eventsOf(file);
    if (!times.every(event => event.editable)) return file;
    return { ...file, events: events.map((event, i) => ({ event, time: times[i]!.time! })).sort((a, b) => a.time - b.time).map(({ event }) => event) };
  }
  const { index } = change, event = record(events[index]);
  if (change.kind === 'remove') return { ...file, events: events.filter((_, i) => i !== index) };
  if (!event) return file;
  const next = { ...event };
  if (change.kind === 'field') {
    if (change.value == null || change.value === '') delete next[change.key];
    else next[change.key] = change.value;
  } else if (change.kind === 'target') {
    const { collection } = change.row.ref;
    next[collection === 'buses' ? bus.key : line.key] = identifierOf(collection, change.row.value);
  } else {
    const type = typeOf(event);
    for (const key of [type?.on.key, ...type?.fields?.map(field => field.key) ?? []]) if (key) delete next[key];
    Object.assign(next, eventFor(change.type, change.row));
  }
  events[index] = next;
  return { ...file, events };
}
