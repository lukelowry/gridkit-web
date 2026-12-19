import type { classesOf } from '../table/rows.js';
import type { RunValues } from '../results/values.svelte.js';
import type {
  CaseFields, CaseIssue, Recording, Model, ElementTarget, FieldInfo, FileIndex, JsonObject, Partition, SolverFile, StudyIssue,
  WantedOutput,
} from 'solver';
import type { Fields } from 'latkit';
import type { Drawing } from '../network/defaults.js';
import type { TableSort, TableWindow } from '../table/source.js';

// What the page asks its case's worker, and what each answer holds. The worker reads every row; the page keeps what it answered.

/** What the case's worker reads of every row once, for the page to keep while the case is open. */
export interface CaseSummary {
  readonly classes: ReturnType<typeof classesOf>;
  readonly positiveBusNumbers: boolean;
  readonly infiniteBus: boolean;
  readonly geographic: boolean;
  readonly monitored: ReadonlyMap<string, ReadonlySet<string>>;
  readonly drawing: { readonly network: Drawing; readonly geographic: Drawing };
  readonly counts: ReadonlyMap<string, number>;
  /** The least and greatest value each device class gives each of its parameters. */
  readonly parameters: ReadonlyMap<string, ReadonlyMap<string, readonly [number, number]>>;
}
/** State metadata used by the page. The case worker owns the parsed values. */
export interface InspectedState {
  readonly id: number;
  readonly offline: readonly string[];
  readonly fields: ReadonlyMap<string, readonly FieldInfo[]>;
  readonly issues: readonly string[];
}
export interface Batch { ids: string[]; fields: Fields }
/** Event issues, selections and the first available target of each kind. */
export interface ScheduleCheck {
  readonly issues: StudyIssue[];
  readonly selected: (string | undefined)[];
  readonly bus?: string | undefined;
  readonly branch?: string | undefined;
}
export type RecordingTables = ReadonlyMap<string, { readonly ids: readonly string[]; readonly first: number }>;

export interface RecordingRequest {
  selection?: unknown;
  wanted: readonly WantedOutput[];
  registry?: { revision: string; models: readonly Model[] };
}
export type CaseRecording = Recording & { branches: Map<string, string>; tables: RecordingTables };

export interface CaseRequests {
  open: { args: { file: File; sources: readonly File[]; models: readonly Model[] }; result: { index: FileIndex; summary: CaseSummary; name: string; input: Blob } };
  models: {
    args: { models: readonly Model[] };
    result: { fields: CaseFields; monitored: CaseSummary['monitored']; state: InspectedState | undefined };
  };
  issues: { args: { id?: string }; result: readonly CaseIssue[] };
  columns: { args: { table: string; names: string[]; offset: number; state?: number }; result: Batch };
  pack: { args: undefined; result: Blob };
  partition: { args: { file: File }; result: Partition };
  state: { args: { file: File; id: number }; result: InspectedState };
  elementState: { args: { state: number; id: string }; result: JsonObject | undefined };
  categories: { args: { state: number | null; target: ElementTarget; field: string }; result: (number | string)[] };
  schedule: { args: { study: SolverFile }; result: ScheduleCheck };
  frame: { args: { layout?: Pick<RunValues, 'target' | 'rows' | 'outputs'>; sample: Pick<RunValues, 'at' | 'values'> | null }; result: void };
  window: { args: TableRead & { offset: number; limit: number }; result: TableWindow };
  locate: { args: TableRead & { id: string }; result: number | null };
}
export type TableSelection =
  | { name: 'model' | 'state'; state: number | null; target: ElementTarget | null; keys: readonly string[] }
  | { name: 'events'; group: 'buses' | 'branches' };
export type TableRead = TableSelection & { query: string; sort: TableSort | null };
export type Request = { [K in keyof CaseRequests]: { kind: K; args: CaseRequests[K]['args'] } }[keyof CaseRequests];
/** The worker's answer: its value, or why not, by name, so an abort stays one. */
export type Answer = { value: unknown } | { error: { name: string; message: string } };
export const batchSize = 2048;
