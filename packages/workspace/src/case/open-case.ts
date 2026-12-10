import type { RunValues } from '../simulation/values.svelte.js';
import type { CaseDocument } from '@gridkit/library';
import { indexedDocument } from '@gridkit/library/case-file';
import type { Models } from '@gridkit/library/models';
import type { TableSource } from '../table/source.js';
import type { Answer, CaseRequests, CaseSummary, Message, TableSelection } from './protocol.js';

/** A case open in its worker: the document this page reads, what the worker read of it once, and what the page asks it. */
export interface OpenCase {
  readonly document: CaseDocument;
  readonly summary: CaseSummary;
  ask<K extends keyof CaseRequests>(kind: K, args: CaseRequests[K]['args'], signal?: AbortSignal): Promise<CaseRequests[K]['result']>;
  frame(value: RunValues | null): Promise<void>;
  /** The rows `selection` names, read only once `ready` settles. */
  table(selection: TableSelection, ready?: Promise<void>): TableSource;
  /** The same case under `models`, read by the same worker. */
  withModels(models: Models | null): Promise<OpenCase>;
  /** Ends the worker, and every case read from it. */
  close(): void;
}

/**
 * `file`, open in a worker of its own: it indexes the case, then answers rendering reads, table queries, state and study checks,
 * and compiles for the solver until the case closes. `worker` is where it is served; tests give a port to one in their thread.
 */
export async function openCase(file: File, models: Models | null, signal: AbortSignal,
  worker: Worker | MessagePort = new Worker(new URL('./case.worker.ts', import.meta.url), { type: 'module' })): Promise<OpenCase> {
  const life = new AbortController();
  const close = (reason?: unknown) => {
    life.abort(reason);
    if ('terminate' in worker) worker.terminate(); else worker.close();
  };
  if ('onerror' in worker) worker.onerror = event => close(new Error(event.message || 'The case worker stopped.'));
  worker.onmessageerror = () => close(new Error('The case worker sent an unreadable reply.'));
  let revision = 0;
  function ask<K extends keyof CaseRequests>(version: number, kind: K, args: CaseRequests[K]['args'], cancel?: AbortSignal): Promise<CaseRequests[K]['result']> {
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
      try { worker.postMessage({ revision: version, request: { kind, args } } as Message, [port2]); }
      catch (error) { finish(); port2.close(); reject(error); }
    });
  }
  try {
    const [text, { index, summary }] = await Promise.all([
      file.text(), ask(0, 'open', { file, models: models && [...models] }, signal),
    ]);
    signal.throwIfAborted();
    const view = indexedDocument(text, index, models);
    let rows: RunValues['rows'] | undefined;
    const opened = (document: CaseDocument, summary: CaseSummary, version: number): OpenCase => ({
      document, summary, close,
      ask: (kind, args, cancel) => ask(version, kind, args, cancel),
      frame(value) {
        const layout = value && rows !== value.rows ? { rows: value.rows, target: value.target, outputs: value.outputs } : undefined;
        rows = value?.rows;
        return ask(version, 'frame', { ...(layout && { layout }), sample: value && { at: value.at, values: value.values } });
      },
      table: (selection, ready) => ({
        async window(query, sort, offset, limit, cancel) {
          await ready;
          return ask(version, 'window', { ...selection, query, sort, offset, limit }, cancel);
        },
        async locate(id, query, sort, cancel) {
          await ready;
          return ask(version, 'locate', { ...selection, query, sort, id }, cancel);
        },
      }),
      async withModels(models) {
        const next = ++revision;
        const { catalog, summary } = await ask(next, 'models', { models: models && [...models] });
        return opened(view.bind(models, catalog), summary, next);
      },
    });
    return opened(view.document, summary, 0);
  } catch (error) { close(error); throw error; }
}

