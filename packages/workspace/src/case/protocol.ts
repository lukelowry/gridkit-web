import type { classesOf } from '../table/rows.js';
import type { RecordingTables } from '../simulation/compile.js';
import type { RunValues } from '../simulation/values.svelte.js';
import type { ElementTarget, FieldInfo, JsonObject } from '@gridkit/library';
import type { Catalog, FileIndex } from '@gridkit/library/case-file';
import type { Model } from '@gridkit/library/models';
import type { Channel, Partition, SolverFile, StudyIssue, WantedOutput } from '@gridkit/library/gridkit';
import type { Fields } from 'latkit';
import type { Drawing } from '../mappings/defaults.js';
import type { TableSort, TableWindow } from '../table/source.js';

// What the page asks its case's worker, and what each answer holds. The worker reads every row; the page keeps what it answered.

/** What the case's worker reads of every row once, for the page to keep while the case is open. */
export interface CaseSummary {
  readonly classes: ReturnType<typeof classesOf>;
  readonly geographic: boolean;
  readonly monitored: ReadonlyMap<string, ReadonlySet<string>>;
  readonly drawing: { readonly network: Drawing; readonly geographic: Drawing };
  readonly counts: ReadonlyMap<string, number>;
}
/** State metadata used by the page. The case worker owns the parsed values. */
export interface InspectedState {
  readonly id: number;
  readonly offline: readonly string[];
  readonly fields: ReadonlyMap<string, readonly FieldInfo[]>;
  readonly issues: readonly string[];
}
export interface Batch { ids: string[]; fields: Fields }
/** What the engine finds of a study: its issues by path, the element each event names, and a bus and a line new events may name. */
export interface StudyCheck {
  readonly issues: StudyIssue[];
  readonly selected: (string | undefined)[];
  readonly bus?: string | undefined;
  readonly branch?: string | undefined;
}
export interface CaseRequests {
  open: { args: { file: File; models: Model[] | null }; result: { index: FileIndex; summary: CaseSummary } };
  models: { args: { models: Model[] | null }; result: { catalog: Catalog; summary: CaseSummary } };
  columns: { args: { table: string; names: string[]; offset: number; state?: number }; result: Batch };
  compile: { args: { wanted: readonly WantedOutput[] }; result: { name: string; channels: readonly Channel[]; branches: Map<string, string>; tables: RecordingTables } };
  file: { args: { name: string }; result: Blob };
  partition: { args: { file: File }; result: Partition };
  state: { args: { file: File; id: number }; result: InspectedState };
  elementState: { args: { state: number; id: string }; result: JsonObject | undefined };
  categories: { args: { state: number | null; target: ElementTarget; field: string }; result: (number | string)[] };
  study: { args: { study: SolverFile }; result: StudyCheck };
  frame: { args: { layout?: Pick<RunValues, 'target' | 'rows' | 'outputs'>; sample: Pick<RunValues, 'at' | 'values'> | null }; result: void };
  window: { args: TableRead & { offset: number; limit: number }; result: TableWindow };
  locate: { args: TableRead & { id: string }; result: number | null };
}
export type TableSelection =
  | { name: 'model' | 'state'; state: number | null; target: ElementTarget | null; keys: readonly string[] }
  | { name: 'events'; group: 'buses' | 'branches' };
export type TableRead = TableSelection & { query: string; sort: TableSort | null };
export type Request = { [K in keyof CaseRequests]: { kind: K; args: CaseRequests[K]['args'] } }[keyof CaseRequests];
/** One request, and the catalog revision it was asked under: a request asked under an earlier one is refused. */
export interface Message { readonly request: Request; readonly revision: number }
/** The worker's answer: its value, or why not, by name, so an abort stays one. */
export type Answer = { value: unknown } | { error: { name: string; message: string } };
export const batchSize = 2048;
