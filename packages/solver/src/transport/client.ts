import { z } from 'zod';
import { Models, modelsSchema, type NamedFile, type SolverFile } from 'formats';
import { artifactFiles, isTerminal, SolverError, type Artifact, type ArtifactName, type Run, type RunId, type Solver } from '../solver.js';
import type { ArtifactHeader } from '../results.js';
import { Requests } from '../requests.js';
import type { Command, Event } from './protocol.js';
import { resultRequests } from '../results/client.js';
import { RunUpdates, updateOf } from './updates.js';

const solverInfoSchema = z.strictObject({
  revision: z.string().min(1),
  models: modelsSchema,
  engine: z.record(z.string(), z.string()).refine(value => !!value.GridKit).readonly(),
});

/**
 * The page's side of a solver, whichever does the work: commands to its worker, and each run's updates as it tells them.
 */
export async function client<Options>(worker: Worker | MessagePort, options: Options, signal?: AbortSignal): Promise<Solver> {
  const link = new Link(worker);
  try {
    signal?.throwIfAborted();
    const info = solverInfoSchema.safeParse(await link.command({ op: 'open', options }, [], signal));
    if (!info.success) throw new SolverError('protocol', 'The solver returned invalid engine or model information.');
    const { engine, revision, models } = info.data;
    return { engine, revision, models: new Models(models, revision),
      start: (solver, files) => link.start(solver, files), close: () => link.close() };
  } catch (cause) { link.close(); throw cause; }
}

class Link {
  #requests: Requests<Command>;
  /** Each run still going, by the name this page gave it. */
  #runs = new Map<RunId, RunUpdates>();
  /** Inputs a pending run may request by name. */
  #files = new Map<RunId, readonly NamedFile[]>();

  constructor(worker: Worker | MessagePort) {
    this.#requests = new Requests<Command>(worker, said => this.close(new SolverError('internal', said || 'The solver stopped.')),
      ({ code, message }) => new SolverError(String(code), message), event => {
        const data = event as Event;
        if (data.kind === 'status') {
          this.#runs.get(data.run)?.publish(updateOf(data.status));
          if (isTerminal(data.status.state)) this.#runs.delete(data.run);
        } else if (data.kind === 'lost') {
          this.#runs.get(data.run)?.finish(new SolverError(data.error.code, data.error.message));
          this.#runs.delete(data.run);
        } else if (data.kind === 'need') {
          void this.#give(data.run, data.name);
        }
      });
  }

  command(command: Command, transfer: Transferable[] = [], signal?: AbortSignal): Promise<unknown> {
    return this.#requests.ask(command, signal, transfer);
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
        if (!this.#requests.closed) await this.command({ op: 'release', run });
      }, () => {}),
      artifacts,
    };
  }

  close(error: Error = new DOMException('The solver closed.', 'AbortError')) {
    if (this.#requests.closed) return;
    for (const updates of this.#runs.values()) updates.finish(error);
    this.#runs.clear();
    this.#files.clear();
    this.#requests.close(error);
  }
}

/** What a run offers, each as its solver gives it: a link, or bytes made as they are written. */
async function artifactsOf(results: () => Promise<MessagePort>): Promise<readonly Artifact[]> {
  const asker = resultRequests(await results());
  try {
    const items = await Promise.all((Object.keys(artifactFiles) as ArtifactName[]).map(async (name): Promise<Artifact | null> => {
      const file = artifactFiles[name], header = await asker.ask<ArtifactHeader>({ kind: 'artifact', name });
      if (!header) return null;
      return header.href ? { name, file, href: header.href } : { name, file, write: output => written(results, name, output) };
    }));
    return items.filter(item => item !== null);
  } finally { asker.close(new DOMException('Download closed.', 'AbortError'), { kind: 'close' }); }
}
/** Writes the artifact `name` into `output` as its solver makes it, a part each time the last is written, and closes it. */
async function written(results: () => Promise<MessagePort>, name: ArtifactName, output: WritableStream<Uint8Array>) {
  const asker = resultRequests(await results()), writer = output.getWriter();
  try {
    await asker.ask({ kind: 'artifact', name });
    while (true) {
      const chunk = await asker.ask<ArrayBuffer | null>({ kind: 'chunk' });
      if (!chunk) break;
      await writer.write(new Uint8Array(chunk));
    }
    await writer.close();
  } finally { writer.releaseLock(); asker.close(new DOMException('Download closed.', 'AbortError'), { kind: 'close' }); }
}
