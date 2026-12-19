import type { CompiledFile } from 'solver/messagepack';
import { nativeFile } from '../study/inputs.js';
import { caseReader, indexedDocument, Models, targetKey,
  type CaseDocument, type NamedFile, type Recording, type WantedOutput } from 'solver';
import type { RunValues } from '../results/values.svelte.js';
import type { TableSource } from '../table/source.js';
import { indexedColumns, targetOfTable } from '../domain/data.js';
import { batchSize, type Batch, type RecordingTables, type Answer, type CaseRequests, type CaseSummary, type InspectedState, type Request, type TableSelection } from './protocol.js';

interface RecordingRequest {
  selection?: unknown;
  wanted: readonly WantedOutput[];
  models?: Models;
}
interface CaseRecording {
  readonly recording: Recording;
  readonly branches: Map<string, string>;
  readonly tables: RecordingTables;
}

/** A case open in its worker: the document this page reads, what the worker read of it once, and what the page asks it. */
export interface OpenCase {
  readonly document: CaseDocument;
  readonly summary: CaseSummary;
  readonly input: NamedFile;
  columns(table: string, names: string[], offset: number, signal: AbortSignal, state?: number): Promise<Batch>;
  recording(endpoint: string, request: RecordingRequest): CaseRecording;
  setModels(models: Models): Promise<InspectedState | undefined>;
  ask<K extends keyof CaseRequests>(kind: K, args: CaseRequests[K]['args'], signal?: AbortSignal): Promise<CaseRequests[K]['result']>;
  frame(value: RunValues | null): Promise<void>;
  /** The rows `selection` names, read only once `ready` settles. */
  table(selection: TableSelection, ready?: Promise<void>): TableSource;
  /** Ends the worker, and every case read from it. */
  close(): void;
}

/** The case stays open while the worker answers queries about the same immutable input. */
export async function openCase(file: CompiledFile, signal: AbortSignal, worker: Worker | MessagePort, models = Models.empty): Promise<OpenCase> {
  const life = new AbortController();
  const close = (reason?: unknown) => {
    life.abort(reason);
    if ('terminate' in worker) worker.terminate(); else worker.close();
  };
  if ('onerror' in worker) worker.onerror = event => close(new Error(event.message || 'The case worker stopped.'));
  worker.onmessageerror = () => close(new Error('The case worker sent an unreadable reply.'));
  function ask<K extends keyof CaseRequests>(kind: K, args: CaseRequests[K]['args'], cancel?: AbortSignal): Promise<CaseRequests[K]['result']> {
    const active = cancel ? AbortSignal.any([life.signal, cancel]) : life.signal;
    active.throwIfAborted();
    return new Promise((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      const finish = () => { active.removeEventListener('abort', abort); port1.close(); };
      const abort = () => { finish(); reject(active.reason); };
      active.addEventListener('abort', abort, { once: true });
      port1.onmessage = ({ data }: MessageEvent<Answer>) => {
        finish();
        if ('value' in data) resolve(data.value as CaseRequests[K]['result']);
        else reject(data.error.name === 'AbortError' ? new DOMException(data.error.message, 'AbortError') : new Error(data.error.message));
      };
      try { worker.postMessage({ kind, args } as Request, [port2]); }
      catch (error) { finish(); port2.close(); reject(error); }
    });
  }
  try {
    const opened = await ask('open', { file, models: [...models] }, signal);
    signal.throwIfAborted();
    let document = $state.raw(indexedDocument(caseReader, opened.index, models));
    let summary = $state.raw(opened.summary);
    // Share each active selection across runs.
    const recordings = new Map<string, { key: string; models: Models; data: CaseRecording }>();
    const input = nativeFile(file, 'case', { digest: opened.index.digest, size: opened.index.bytes.byteLength });
    let layout: ReturnType<typeof recordingTables> | undefined;
    let rows: RunValues['rows'] | undefined;
    return {
      close, ask, input,
      async columns(table, names, offset, signal, state) {
        if (state !== undefined) return ask('columns', { table, names, offset, state }, signal);
        const direct = indexedColumns(opened.index, table, names, offset, batchSize);
        if (direct?.ids) return { ids: direct.ids, fields: direct.fields };
        const batch = await ask('columns', { table, names: direct?.missing ?? names, offset }, signal);
        return direct ? { ids: batch.ids, fields: { ...batch.fields, ...direct.fields } } : batch;
      },
      get document() { return document; },
      get summary() { return summary; },
      recording(endpoint, request) {
        const { models = document.models, wanted, selection } = request;
        const key = selection === undefined
          ? JSON.stringify([...new Set(wanted.map(item => JSON.stringify([targetKey(item), item.output])))].sort())
          : JSON.stringify({ selection });
        let entry = [...recordings.values()].find(value => value.key === key && value.models.equals(models));
        if (!entry) {
          const recording = caseReader.recording(document, wanted, selection, models);
          const { tables, branches } = layout ??= recordingTables(opened.index, opened.summary);
          const active: RecordingTables = new Map([...tables].filter(([table]) => Object.hasOwn(recording.monitored_variables, table)));
          entry = { key, models, data: { recording, branches, tables: active } };
        }
        recordings.set(endpoint, entry);
        return entry.data;
      },
      async setModels(models) {
        const next = await ask('models', { models: [...models] });
        recordings.clear();
        document = document.withModels(models, next.fields);
        summary = { ...summary, monitored: next.monitored };
        return next.state;
      },
      frame(value) {
        const layout = value && rows !== value.rows ? { rows: value.rows, target: value.target, outputs: value.outputs } : undefined;
        rows = value?.rows;
        return ask('frame', { ...(layout && { layout }), sample: value && { at: value.at, values: value.values } });
      },
      table: (selection, ready) => ({
        async window(query, sort, offset, limit, cancel) {
          await ready;
          return ask('window', { ...selection, query, sort, offset, limit }, cancel);
        },
        async locate(id, query, sort, cancel) {
          await ready;
          return ask('locate', { ...selection, query, sort, id }, cancel);
        },
      }),
    };
  } catch (error) { close(error); throw error; }
}

function recordingTables(index: CaseDocument['layout'], summary: CaseSummary) {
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
