import type { CaseDocument } from '@gridkit/library';
import { indexedDocument } from '@gridkit/library/case-file';
import type { Models } from '@gridkit/library/models';
import { queries, type Answer, type CaseRequests, type CaseSummary } from './case-queries.js';

export interface OpenCase {
  document: CaseDocument;
  bind(models: Models | null): Promise<CaseDocument>;
  close(): void;
}

/** A case's worker owns indexing, rendering reads, table queries and solver compilation until the case closes. */
export async function openCase(file: File, models: Models | null, signal: AbortSignal): Promise<OpenCase> {
  const worker = new Worker(new URL('./case.worker.ts', import.meta.url), { type: 'module' });
  const life = new AbortController();
  const close = (reason?: unknown) => { life.abort(reason); worker.terminate(); };
  worker.onerror = event => close(new Error(event.message || 'The case worker stopped.'));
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
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.value as CaseRequests[K]['result']);
      };
      try { worker.postMessage({ revision: version, request: { kind, args } }, [port2]); }
      catch (error) { finish(); port2.close(); reject(error); }
    });
  }
  function attach(document: CaseDocument, summary: CaseSummary, version: number) {
    queries.set(document, { summary, ask: (kind, args, signal) => ask(version, kind, args, signal) });
    return document;
  }
  try {
    const [text, { index, summary }] = await Promise.all([
      file.text(), ask(0, 'open', { file, models: models && [...models] }, signal),
    ]);
    signal.throwIfAborted();
    const view = indexedDocument(text, index, models);
    const document = attach(view.document, summary, 0);
    return { document, close, async bind(models) {
      const version = ++revision;
      const next = await ask(version, 'models', { models: models && [...models] });
      return attach(view.bind(models, next.catalog), next.summary, version);
    } };
  } catch (error) { close(error); throw error; }
}
