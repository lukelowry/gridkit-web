import type { Solver } from 'solver';
import { Connection } from './connection.svelte.js';
import type { Connect, Services } from './workspace.svelte.js';

export interface SolverChoice {
  readonly name: string;
  readonly address: string;
  readonly open: Connect<Solver>;
}

export interface SelectedSolver {
  readonly choice: SolverChoice;
  readonly connection: Connection<Solver>;
  /** Only this solver waits for its resident case or state to finish loading. */
  loading?: Promise<void>;
}

function selected(choice: SolverChoice): SelectedSolver {
  return { choice, connection: new Connection(choice.open, client => client.close()) };
}

/** Selection order is stable across connection and execution races. Only selected endpoints connect. */
export class Solvers {
  #catalog: Connection<readonly SolverChoice[]>;
  #added = $state.raw<readonly SolverChoice[]>([]);
  #selected = $state.raw<readonly SelectedSolver[]>([]);
  #adding = $state.raw<AbortController>();
  #closed = false;

  constructor(private services: Pick<Services, 'solvers' | 'service'>, private locked: () => boolean) {
    this.#catalog = new Connection(async signal => {
      const choices = await services.solvers();
      signal.throwIfAborted();
      if (!choices.length) throw new Error('No solver configured.');
      const first = selected(choices[0]!);
      this.#selected = [first];
      void first.connection.connect();
      return choices;
    });
  }

  get selected() { return this.#selected; }
  get choices() { return [...this.#catalog.value ?? [], ...this.#added]; }
  get added() { return this.#added; }
  get adding() { return !!this.#adding; }
  get disabled() { return this.#closed || this.locked() || this.adding || !this.#catalog.value; }
  get status() { return this.#selected[0]?.connection.status ?? (this.#catalog.value ? 'absent' : this.#catalog.status); }
  get error() { return this.#catalog.error || this.#selected.find(item => item.connection.error)?.connection.error || ''; }
  find(choice: SolverChoice) { return this.#selected.find(item => item.choice === choice); }

  async connect() {
    if (!this.#catalog.value) {
      await this.#catalog.connect();
      const first = this.#selected[0]?.connection;
      if (first?.pending) await first.connect();
      return;
    }
    await Promise.all(this.#selected.map(item => item.connection.connect()));
  }
  recover() {
    this.#catalog.recover();
    for (const { connection } of this.#selected) connection.recover();
  }

  async add(name: string, address: string, signal: AbortSignal) {
    if (this.disabled) throw new Error('Wait for the current operation to finish.');
    name = name.trim();
    if (!name || name.length > 48) throw new Error('Enter a name of up to 48 characters.');
    const choice = this.services.service(name, address.trim());
    if (this.choices.some(item => item.address === choice.address || item.name.toLowerCase() === name.toLowerCase()))
      throw new Error('That solver name or address is already in use.');
    const item = selected(choice), attempt = this.#adding = new AbortController();
    const life = AbortSignal.any([attempt.signal, signal]);
    const cancel = () => item.connection.dispose();
    life.addEventListener('abort', cancel, { once: true });
    try {
      life.throwIfAborted();
      await item.connection.connect();
      life.throwIfAborted();
      if (!item.connection.value) throw new Error(item.connection.error);
      if (this.locked()) throw new Error('The case is busy.');
      this.#added = [...this.#added, choice];
      this.#selected = [...this.#selected, item];
    } catch (cause) { cancel(); throw cause; }
    finally { life.removeEventListener('abort', cancel); this.#adding = undefined; }
  }

  remove(choice: SolverChoice) {
    if (!this.disabled && !this.find(choice)) this.#added = this.#added.filter(item => item !== choice);
  }

  select(choice: SolverChoice, enabled: boolean) {
    if (this.disabled || !this.choices.includes(choice)) return;
    const current = this.find(choice);
    if (enabled && !current) {
      const item = selected(choice);
      this.#selected = [...this.#selected, item];
      void item.connection.connect();
    } else if (!enabled && current) {
      this.#selected = this.#selected.filter(item => item !== current);
      current.connection.dispose();
    }
  }

  dispose() {
    this.#closed = true;
    this.#adding?.abort();
    this.#catalog.dispose();
    for (const item of this.#selected) item.connection.dispose();
  }
}
