import type { NamedFile, SolverFile } from '../solver.js';
import { z } from 'zod';
import { Models, modelsSchema } from '../model/models.js';
import { artifactFiles, isTerminal, SolverError, type Artifact, type ArtifactName, type Run, type RunId, type Solver } from '../solver.js';
import type { ArtifactHeader, Command, Event } from './protocol.js';
import { Asker } from './reply.js';
import { RunUpdates, updateOf } from './updates.js';

const solverInfoSchema = z.strictObject({
  revision: z.string().min(1),
  preparation: z.boolean().optional(),
  formats: z.record(z.string().min(1), z.strictObject({
    native: z.boolean(), caseEncoding: z.enum(['json', 'msgpack']),
    positiveBusNumbers: z.boolean(), synchronousReference: z.boolean(),
    models: modelsSchema, states: z.boolean(), partitions: z.boolean(), events: z.array(z.string()).readonly(),
  })).refine(formats => Object.keys(formats).length > 0),
  engine: z.record(z.string(), z.string()).refine(value => Object.keys(value).length > 0).readonly(),
});

type Commanding = Command extends infer C ? C extends Command ? Omit<C, 'id'> : never : never;
type Answered = Extract<Event, { kind: 'answer' }>;

/** The page's side of a solver, whichever does the work: commands to its worker, and each run's updates as it tells them. */
export async function client<Options>(worker: Worker | MessagePort, options: Options, signal?: AbortSignal): Promise<Solver> {
  const link = new Link(worker);
  try {
    signal?.throwIfAborted();
    const answer = await link.command({ op: 'open', options }, [], signal);
    const info = solverInfoSchema.safeParse(answer.info);
    if (!info.success) throw new SolverError('protocol', 'The solver returned invalid engine or model information.');
    const { engine, revision } = info.data;
    const formats = new Map(Object.entries(info.data.formats).map(([name, { models, ...format }]) =>
      [name, { ...format, models: new Models(models, `${revision}/${name}`) }] as const));
    return { engine, revision, formats,
      ...info.data.preparation && { prepare: link.prepare.bind(link) },
      start: (solver, files) => link.start(solver, files), close: () => link.close() };
  } catch (cause) { link.close(); throw cause; }
}

class Link {
  #id = 0;
  #answers = new Map<number, { resolve(answer: Answered): void; reject(error: unknown): void }>();
  /** Each run still going, by the name this page gave it. */
  #runs = new Map<RunId, RunUpdates>();
  /** Inputs a pending selection or run may request by name. */
  #files = new Map<RunId, readonly NamedFile[]>();
  #closed: Error | undefined;

  constructor(private worker: Worker | MessagePort) {
    worker.onmessage = ({ data }: MessageEvent<Event>) => {
      if (data.kind === 'status') {
        this.#runs.get(data.run)?.publish(updateOf(data.status));
        if (isTerminal(data.status.state)) this.#runs.delete(data.run);
      } else if (data.kind === 'lost') {
        this.#runs.get(data.run)?.finish(new SolverError(data.error.code, data.error.message));
        this.#runs.delete(data.run);
      } else if (data.kind === 'need') {
        void this.#give(data.run, data.name);
      } else {
        const answer = this.#answers.get(data.id);
        this.#answers.delete(data.id);
        if (data.error) answer?.reject(new SolverError(data.error.code, data.error.message)); else answer?.resolve(data);
      }
    };
    if ('onerror' in worker) worker.onerror = event => { event.preventDefault(); this.close(new SolverError('internal', event.message || 'The solver stopped.')); };
  }

  command(command: Commanding, transfer: Transferable[] = [], signal?: AbortSignal): Promise<Answered> {
    if (this.#closed) return Promise.reject(this.#closed);
    const id = this.#id++;
    return new Promise((resolve, reject) => {
      const abort = () => { this.#answers.delete(id); reject(signal!.reason); };
      this.#answers.set(id, {
        resolve: answer => { signal?.removeEventListener('abort', abort); resolve(answer); },
        reject: error => { signal?.removeEventListener('abort', abort); reject(error); },
      });
      signal?.addEventListener('abort', abort, { once: true });
      this.worker.postMessage({ ...command, id }, { transfer });
    });
  }

  /** Gives the solver a file `run` names, opened now that it asks, or says why it cannot. */
  async #give(run: RunId, name: string) {
    let file: Blob;
    try {
      const named = this.#files.get(run)?.find(file => file.name === name);
      if (!named) throw new SolverError('missing', `The run names a file it was not given: ${name}.`);
      file = await named.open();
    } catch (cause) {
      this.command({ op: 'give', run, name, error: SolverError.of(cause) }).catch(() => {});
      return;
    }
    this.command({ op: 'give', run, name, file }).catch(() => {});
  }

  async prepare(solver: SolverFile, files: readonly NamedFile[]) {
    const request = crypto.randomUUID();
    this.#files.set(request, files);
    try { await this.command({ op: 'prepare', solver, request }); }
    finally { this.#files.delete(request); }
  }

  start(solver: SolverFile, files: readonly NamedFile[]): Run {
    const run = crypto.randomUUID(), updates = new RunUpdates();
    this.#runs.set(run, updates);
    this.#files.set(run, files);
    const accepted = this.command({ op: 'start', run, solver }).then(() => {});
    accepted.catch(cause => {
      this.#runs.delete(run);
      if (cause instanceof SolverError && cause.code === 'cancelled') updates.publish({ state: 'cancelled', progress: null });
      else updates.finish(cause);
    }).finally(() => this.#files.delete(run));
    let released: Promise<void> | undefined;
    const results = async () => {
      await accepted;
      if (released) throw new SolverError('expired', 'This simulation has expired.');
      const { port1, port2 } = new MessageChannel();
      try {
        await this.command({ op: 'results', run, port: port1 }, [port1]);
        return port2;
      } catch (cause) {
        // Closing a solver can race the reply to a transferred results port.
        port2.close();
        throw cause;
      }
    };
    const artifacts = updates.ended.then(() => artifactsOf(results));
    // A run that never ends offers nothing; whoever asks hears why.
    artifacts.catch(() => {});
    return {
      accepted,
      updates: signal => updates.watch(signal),
      cancel: () => isTerminal(updates.current.state) ? Promise.resolve() : this.command({ op: 'cancel', run }).then(() => {}),
      results,
      release: () => released ??= accepted.then(async () => {
        await updates.ended.catch(() => {});
        if (!this.#closed) await this.command({ op: 'release', run });
      }, () => {}),
      artifacts,
    };
  }

  close(error: Error = new DOMException('The solver closed.', 'AbortError')) {
    if (this.#closed) return;
    this.#closed = error;
    for (const updates of this.#runs.values()) updates.finish(error);
    this.#runs.clear();
    this.#files.clear();
    if ('terminate' in this.worker) this.worker.terminate(); else this.worker.close();
    for (const answer of this.#answers.values()) answer.reject(error);
    this.#answers.clear();
  }
}

/** What a run offers, each as its solver gives it: a link, or bytes made as they are written. */
async function artifactsOf(results: () => Promise<MessagePort>): Promise<readonly Artifact[]> {
  const asker = new Asker(await results());
  try {
    const items = await Promise.all((Object.keys(artifactFiles) as ArtifactName[]).map(async (name): Promise<Artifact | null> => {
      const file = artifactFiles[name], { header } = await asker.ask<ArtifactHeader>({ op: 'artifact', name });
      if (!header) return null;
      return header.href ? { name, file, href: header.href } : { name, file, write: output => written(results, name, output) };
    }));
    return items.filter(item => item !== null);
  } finally { asker.close(); }
}
/** Writes the artifact `name` into `output` as its solver makes it, a part each time the last is written, and closes it. */
async function written(results: () => Promise<MessagePort>, name: ArtifactName, output: WritableStream<Uint8Array>) {
  const asker = new Asker(await results()), writer = output.getWriter();
  try {
    const { parts } = await asker.ask({ op: 'artifact', name });
    for await (const part of parts) await writer.write(new Uint8Array(part));
    await writer.close();
  } finally { writer.releaseLock(); asker.close(); }
}
