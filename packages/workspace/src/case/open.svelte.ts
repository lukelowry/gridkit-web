import { caseFormat } from 'solver/filenames';
import { targetKey, caseModels, indexedDocument, type CaseDocument, type NamedFile, caseReader, Models } from 'solver';
import type { RunValues } from '../results/values.svelte.js';
import type { TableSource } from '../table/source.js';
import { targetOfTable } from '../domain/data.js';
import type { RecordingTables, CaseRecording, RecordingRequest, Answer, CaseRequests, CaseSummary, InspectedState, Request, TableSelection } from './protocol.js';

/** A case open in its worker: the document this page reads, what the worker read of it once, and what the page asks it. */
export interface OpenCase {
  readonly format: string;
  readonly document: CaseDocument;
  readonly summary: CaseSummary;
  input(native: boolean): NamedFile;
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
export async function openCase(file: File, signal: AbortSignal, worker: Worker | MessagePort, models = Models.empty, sources: readonly File[] = []): Promise<OpenCase> {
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
    const format = caseFormat(file.name);
    const view = caseModels(format, models);
    const opened = await ask('open', { file, sources, models: [...view] }, signal);
    signal.throwIfAborted();
    let document = $state.raw(indexedDocument(caseReader, opened.index, view));
    let summary = $state.raw(opened.summary);
    // Share each active selection across preparations and runs.
    const recordings = new Map<string, { key: string; data: CaseRecording }>();
    const source = { name: opened.name, open: () => opened.input };
    let bytes: Promise<Blob> | undefined;
    const packed = {
      name: opened.name.replace(/\.json$/, '.msgpack'),
      open: () => bytes ??= ask('pack', undefined).catch(error => { bytes = undefined; throw error; }),
    };
    const { buses, devices } = opened.index.keys;
    const tables = new Map<string, { first: number; ids: readonly string[] }>();
    const branches = new Map<string, string>();
    let device = 0;
    for (const [table, count] of opened.summary.counts) {
      if (table === 'Bus') tables.set(table, { first: 0, ids: buses.ids });
      if (targetOfTable(table).collection !== 'devices') continue;
      const indices = devices.classes.get(table)!;
      const ids = Array.from(indices, i => devices.ids[i]!);
      tables.set(table, { first: device, ids });
      device += count;
      if (table === 'Branch') for (const i of indices) branches.set(String(devices.nativeIds[i]), devices.ids[i]!);
    }
    let rows: RunValues['rows'] | undefined;
    return {
      format, close, ask, input: native => native && format === 'gridkit' ? packed : source,
      get document() { return document; },
      get summary() { return summary; },
      recording(endpoint, request) {
        const outputs = request.wanted.map(item => JSON.stringify([targetKey(item), item.output]));
        const key = JSON.stringify([request.registry?.revision, request.selection === undefined
          ? [...new Set(outputs)].sort() : { selection: request.selection }]);
        let entry = [...recordings.values()].find(value => value.key === key);
        if (!entry) {
          const { registry, wanted, selection } = request;
          const models = registry ? new Models(registry.models, registry.revision) : document.models;
          const recording = caseReader.recording(document, wanted, selection, models);
          if (!recording.channels.length) throw new Error('Select at least one output to record.');
          const active: RecordingTables = new Map([...tables].filter(([table]) => Object.hasOwn(recording.monitored_variables, table)));
          entry = { key, data: { ...recording, branches, tables: active } };
        }
        recordings.set(endpoint, entry);
        return entry.data;
      },
      async setModels(registry) {
        const models = caseModels(format, registry);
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
