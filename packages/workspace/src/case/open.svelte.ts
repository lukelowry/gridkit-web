import type { CompiledFile } from 'solver/messagepack';
import { nativeFile } from '../study/inputs.js';
import { caseReader, indexedDocument, Models, Requests, targetKey,
  type CaseDocument, type Monitors, type NamedFile, type WantedOutput } from 'solver';
import type { RunValues } from '../results/values.svelte.js';
import type { TableSource } from '../table/source.js';
import { indexedColumns, targetOfTable } from '../domain/data.js';
import { batchSize, type Batch, type MonitoredTables, type CaseRequests, type CaseSummary, type InspectedState, type Request, type TableSelection } from './protocol.js';

interface MonitorsRequest {
  selection?: unknown;
  wanted: readonly WantedOutput[];
  models?: Models;
}
interface CaseMonitors {
  readonly monitors: Monitors;
  readonly branches: Map<string, string>;
  readonly tables: MonitoredTables;
}

/** A case open in its worker: the document this page reads, what the worker read of it once, and what the page asks it. */
export interface OpenCase {
  readonly document: CaseDocument;
  readonly summary: CaseSummary;
  readonly input: NamedFile;
  columns(table: string, names: string[], offset: number, signal: AbortSignal, state?: number): Promise<Batch>;
  monitors(endpoint: string, request: MonitorsRequest): CaseMonitors;
  setModels(models: Models): Promise<InspectedState | undefined>;
  ask<K extends keyof CaseRequests>(kind: K, args: CaseRequests[K]['args'], signal?: AbortSignal): Promise<CaseRequests[K]['result']>;
  /** Installs `value` as what the state table reads of a run. */
  frame(value: RunValues | null): Promise<void>;
  /** The rows `selection` names. The state table's are read once the last frame is installed. */
  table(selection: TableSelection): TableSource;
  /** Ends the worker, and every case read from it. */
  close(): void;
}

/** The case stays open while the worker answers queries about the same immutable input. */
export async function openCase(file: CompiledFile, signal: AbortSignal, worker: Worker | MessagePort, models = Models.empty): Promise<OpenCase> {
  const requests = new Requests<Request>(worker, said => close(new Error(said || 'The case worker stopped.')));
  const close = (reason: Error = new DOMException('The case closed.', 'AbortError')) => requests.close(reason);
  const ask = <K extends keyof CaseRequests>(kind: K, args: CaseRequests[K]['args'], cancel?: AbortSignal) =>
    requests.ask<CaseRequests[K]['result']>({ kind, args } as Request, cancel);
  try {
    const opened = await ask('open', { file, models: [...models] }, signal);
    signal.throwIfAborted();
    let document = $state.raw(indexedDocument(caseReader, opened.index, models));
    let summary = $state.raw(opened.summary);
    // Share each active selection across runs.
    const selected = new Map<string, { key: string; models: Models; data: CaseMonitors }>();
    const input = nativeFile(file, 'case', { digest: opened.index.digest, size: opened.index.bytes.byteLength });
    let layout: ReturnType<typeof monitoredTables> | undefined;
    let rows: RunValues['rows'] | undefined;
    let framed: Promise<void> | undefined;
    return {
      close: () => close(), ask, input,
      async columns(table, names, offset, signal, state) {
        if (state !== undefined) return ask('columns', { table, names, offset, state }, signal);
        const direct = indexedColumns(opened.index, table, names, offset, batchSize);
        if (direct?.ids) return { ids: direct.ids, fields: direct.fields };
        const batch = await ask('columns', { table, names: direct?.missing ?? names, offset }, signal);
        return direct ? { ids: batch.ids, fields: { ...batch.fields, ...direct.fields } } : batch;
      },
      get document() { return document; },
      get summary() { return summary; },
      monitors(endpoint, request) {
        const { models = document.models, wanted, selection } = request;
        const key = selection === undefined
          ? JSON.stringify([...new Set(wanted.map(item => JSON.stringify([targetKey(item), item.output])))].sort())
          : JSON.stringify({ selection });
        let entry = [...selected.values()].find(value => value.key === key && value.models.equals(models));
        if (!entry) {
          const monitors = caseReader.monitors(document, wanted, selection, models);
          const { tables, branches } = layout ??= monitoredTables(opened.index, opened.summary);
          const active: MonitoredTables = new Map([...tables].filter(([table]) => Object.hasOwn(monitors.monitored_variables, table)));
          entry = { key, models, data: { monitors, branches, tables: active } };
        }
        selected.set(endpoint, entry);
        return entry.data;
      },
      async setModels(models) {
        const next = await ask('models', { models: [...models] });
        selected.clear();
        document = document.withModels(models, next.fields);
        summary = { ...summary, monitored: next.monitored };
        return next.state;
      },
      frame(value) {
        const layout = value && rows !== value.rows ? { rows: value.rows, target: value.target, outputs: value.outputs } : undefined;
        rows = value?.rows;
        return framed = ask('frame', { ...(layout && { layout }), sample: value && { at: value.at, values: value.values } });
      },
      table: selection => ({
        async window(query, sort, offset, limit, cancel) {
          if (selection.name === 'state') await framed;
          return ask('window', { ...selection, query, sort, offset, limit }, cancel);
        },
        async locate(id, query, sort, cancel) {
          if (selection.name === 'state') await framed;
          return ask('locate', { ...selection, query, sort, id }, cancel);
        },
      }),
    };
  } catch (error) { close(); throw error; }
}

function monitoredTables(index: CaseDocument['layout'], summary: CaseSummary) {
  const { buses, devices } = index.keys;
  const tables = new Map<string, { first: number; ids: readonly string[] }>();
  const branches = new Map<string, string>();
  let device = 0;
  for (const [table, count] of summary.counts) {
    if (table === 'Bus') tables.set(table, { first: 0, ids: buses.ids });
    if (targetOfTable(table).collection !== 'devices') continue;
    const indices = devices.classes.get(table)!;
    const ids = Array.from(indices, i => devices.ids[i]!);
    tables.set(table, { first: device, ids });
    device += count;
    if (table === 'Branch') for (const i of indices) branches.set(String(devices.nativeIds[i]), devices.ids[i]!);
  }
  return { tables, branches };
}
