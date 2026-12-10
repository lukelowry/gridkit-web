import type { classesOf } from '../table/rows.js';
import type { RecordingTables } from '../simulation/compile.js';
import type { RunValues } from '../simulation/values.svelte.js';
import { stateFields, type CaseDocument, type State, type FieldInfo, type ElementTarget, targetKey } from '@gridkit/library';
import type { Catalog, FileIndex } from '@gridkit/library/case-file';
import type { Model } from '@gridkit/library/models';
import type { Channel, SolverFile, StudyIssue, WantedOutput } from '@gridkit/library/gridkit';
import type { Fields } from 'latkit';
import type { Drawing } from '../mappings/defaults.js';
import type { TableSort, TableSource, TableWindow } from '../ui/table.js';

export interface CaseSummary {
  readonly classes: ReturnType<typeof classesOf>;
  readonly geographic: boolean;
  readonly monitored: ReadonlyMap<string, ReadonlySet<string>>;
  readonly drawing: { network: Drawing; geographic: Drawing };
  readonly counts: ReadonlyMap<string, number>;
}
export interface Batch { ids: string[]; fields: Fields }
export interface CaseRequests {
  open: { args: { file: File; models: Model[] | null }; result: { index: FileIndex; summary: CaseSummary } };
  models: { args: { models: Model[] | null }; result: { catalog: Catalog; summary: CaseSummary } };
  columns: { args: { table: string; names: string[]; offset: number; state?: number }; result: Batch };
  compile: { args: { wanted: readonly WantedOutput[] }; result: { name: string; channels: readonly Channel[]; branches: Map<string, string>; tables: RecordingTables } };
  file: { args: { name: string }; result: Blob };
  state: { args: { file: File; id: number }; result: { state: State; fields: ReadonlyMap<string, readonly FieldInfo[]>; issues: string[] } };
  study: { args: { study: SolverFile }; result: { issues: StudyIssue[]; selected: (string | undefined)[]; bus?: string | undefined; branch?: string | undefined } };
  frame: { args: { frame: RunValues | null }; result: void };
  window: { args: TableRead & { offset: number; limit: number }; result: TableWindow };
  locate: { args: TableRead & { id: string }; result: number | null };
}
type TableSelection =
  | { name: 'model' | 'state'; state: number | null; target: ElementTarget | null; keys: readonly string[] }
  | { name: 'events'; group: 'buses' | 'branches' };
export type TableRead = TableSelection & { query: string; sort: TableSort | null };

export function caseTable(client: CaseQueries, selection: TableSelection, ready?: Promise<void>): TableSource {
  return {
    async window(query, sort, offset, limit, signal) {
      await ready;
      return client.ask('window', { ...selection, query, sort, offset, limit }, signal);
    },
    async locate(id, query, sort, signal) {
      await ready;
      return client.ask('locate', { ...selection, query, sort, id }, signal);
    },
  };
}
export type Request = { [K in keyof CaseRequests]: { kind: K; args: CaseRequests[K]['args'] } }[keyof CaseRequests];
export type Answer = { value: unknown } | { error: string };
export const batchSize = 2048;
export interface CaseQueries {
  summary: CaseSummary;
  ask<K extends keyof CaseRequests>(kind: K, args: CaseRequests[K]['args'], signal?: AbortSignal): Promise<CaseRequests[K]['result']>;
}
export const queries = new WeakMap<CaseDocument, CaseQueries>();

export const inspectedStates = new WeakMap<State, { document: CaseDocument; id: number; fields: ReadonlyMap<string, readonly FieldInfo[]>; issues: string[] }>();
export function fieldsInState(document: CaseDocument, state: State, target: ElementTarget) {
  const inspected = inspectedStates.get(state);
  return inspected?.document === document ? inspected.fields.get(targetKey(target)) ?? [] : stateFields(document, state, target);
}
