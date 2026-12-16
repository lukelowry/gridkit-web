import { caseFormat, caseModels, indexedDocument, type CaseDocument, type NamedFile, caseReader, Models } from 'solver';
import type { RunValues } from '../results/values.svelte.js';
import type { TableSource } from '../table/source.js';
import type { Answer, CaseRequests, CaseSummary, InspectedState, Request, TableSelection } from './protocol.js';

/** A case open in its worker: the document this page reads, what the worker read of it once, and what the page asks it. */
export interface OpenCase {
  readonly format: string;
  readonly document: CaseDocument;
  readonly summary: CaseSummary;
  setModels(models: Models): Promise<InspectedState | undefined>;
  ask<K extends keyof CaseRequests>(kind: K, args: CaseRequests[K]['args'], signal?: AbortSignal): Promise<CaseRequests[K]['result']>;
  frame(value: RunValues | null): Promise<void>;
  /** The rows `selection` names, read only once `ready` settles. */
  table(selection: TableSelection, ready?: Promise<void>): TableSource;
  /** Ends the worker, and every case read from it. */
  close(): void;
}

/** Keep only the worker request function while the solver can ask for this file. */
export function caseFile({ ask }: OpenCase, name: string): NamedFile {
  return { name, open: () => ask('file', { name }) };
}

/**
 * `file`, open in a worker of its own: it indexes the case, then answers rendering reads, table queries, state and study checks,
 * and compiles for the solver until the case closes. `worker` is where it is served; tests give a port to one in their thread.
 */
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
    let rows: RunValues['rows'] | undefined;
    return {
      format, close, ask,
      get document() { return document; },
      get summary() { return summary; },
      async setModels(registry) {
        const models = caseModels(format, registry);
        const next = await ask('models', { models: [...models] });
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
