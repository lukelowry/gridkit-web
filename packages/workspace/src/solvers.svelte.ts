import { SolverError, type Solver } from 'solver';
import { Connection } from './connection.svelte.js';
import type { Connect, Services } from './workspace.svelte.js';

export interface SolverChoice {
  readonly name: string;
  readonly address: string;
  readonly open: Connect<Solver>;
}

export interface SolverTarget {
  readonly choice: SolverChoice;
  readonly connection: Connection<Solver>;
}

function connectionFor(open: Connect<Solver>) {
  return new Connection(open, client => client.close());
}

export function handleSolverFailure({ connection }: SolverTarget, client: Solver, cause: unknown) {
  const error = SolverError.of(cause);
  if (error.code === 'session_ended') connection.end(client, error.message);
  if (error.code === 'schema_changed') connection.reconnect(client);
}

/** Configuration order determines the initial reference, regardless of connection order. */
export class Solvers {
  #catalog: Connection<readonly SolverTarget[]>;
  #added = $state.raw<readonly SolverTarget[]>([]);
  #adding = $state.raw<AbortController>();
  #approval = $state('');
  #closed = false;

  constructor(private services: Pick<Services, 'solvers' | 'httpSolver'>, private locked: () => boolean) {
    this.#catalog = new Connection<readonly SolverTarget[]>(async signal => {
      const choices = await services.solvers();
      signal.throwIfAborted();
      if (!choices.length) throw new Error('No solver configured.');
      const targets = choices.map(choice => ({ choice, connection: connectionFor(choice.open) }));
      for (const { connection } of targets) void connection.connect();
      return targets;
    }, targets => { for (const { connection } of targets) connection.dispose(); });
  }

  readonly all: readonly SolverTarget[] = $derived.by(() => [...this.#catalog.value ?? [], ...this.#added]);
  get added() { return this.#added; }
  get adding() { return !!this.#adding; }
  /** The code the solver being added asks its operator about, while it waits for them to allow this browser. */
  get approval() { return this.#approval; }
  get disabled() { return this.#closed || this.locked() || this.adding || !this.#catalog.value; }
  get status() { return this.all.some(item => item.connection.value) ? 'ready' : this.all[0]?.connection.status ?? this.#catalog.status; }
  get error() { return this.#catalog.error || this.all.find(item => item.connection.status === 'unreachable')?.connection.error || ''; }

  async connect() {
    const retry = !!this.#catalog.value;
    if (!retry) await this.#catalog.connect();
    await Promise.all(this.all.map(({ connection }) => retry || connection.pending ? connection.connect() : undefined));
  }
  recover() {
    this.#catalog.recover();
    for (const { connection } of this.all) connection.recover();
  }

  /** Adds the solver at `address`, answering the name it goes by. */
  async add(address: string, signal: AbortSignal) {
    if (this.disabled) throw new Error('Wait for the current operation to finish.');
    const endpoint = this.services.httpSolver(address.trim(), code => { if (this.#adding === attempt) this.#approval = code; });
    if (this.all.some(item => item.choice.address === endpoint.address)) throw new Error('Solver already added.');
    const connection = connectionFor(endpoint.open), attempt = this.#adding = new AbortController();
    const life = AbortSignal.any([attempt.signal, signal]);
    const cancel = () => connection.dispose();
    life.addEventListener('abort', cancel, { once: true });
    try {
      life.throwIfAborted();
      // A manually added solver may wait up to 90 seconds for operator approval.
      await connection.connect(120_000);
      life.throwIfAborted();
      if (!connection.value) throw new Error(connection.error);
      if (this.locked()) throw new Error('The case is busy.');
      const used = new Set(this.all.map(item => item.choice.name.toLowerCase()));
      let name = 'GridKit';
      for (let i = 2; used.has(name.toLowerCase()); i++) name = 'GridKit ' + i;
      this.#added = [...this.#added, { choice: { name, ...endpoint }, connection }];
      return name;
    } catch (cause) { cancel(); throw cause; }
    finally {
      life.removeEventListener('abort', cancel);
      this.#adding = undefined;
      this.#approval = '';
    }
  }

  remove(target: SolverTarget) {
    if (this.disabled || !this.#added.includes(target)) return;
    this.#added = this.#added.filter(item => item !== target);
    target.connection.dispose();
  }

  dispose() {
    this.#closed = true;
    this.#adding?.abort();
    this.#catalog.dispose();
    for (const item of this.#added) item.connection.dispose();
    this.#added = [];
  }
}
