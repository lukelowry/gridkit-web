import type { Solver } from 'solver';
import { Connection } from './connection.svelte.js';
import type { Connect, Services } from './workspace.svelte.js';

export interface SolverChoice {
  readonly name: string;
  readonly address: string;
  readonly open: Connect<Solver>;
}

export class Solvers {
  readonly connection: Connection<Solver>;
  #configured = $state.raw<readonly SolverChoice[]>([]);
  #added = $state.raw<readonly SolverChoice[]>([]);
  #selected = $state.raw<SolverChoice>();
  #attempt = $state.raw<AbortController>();
  #closed = false;

  constructor(private services: Pick<Services, 'solvers' | 'service'>, private locked: () => boolean) {
    this.connection = new Connection(async signal => {
      if (!this.#selected) {
        const choices = await services.solvers();
        signal.throwIfAborted();
        if (!choices.length) throw new Error('No solver configured.');
        this.#configured = choices;
        this.#selected = choices[0]!;
      }
      return this.#open(this.#selected, signal);
    }, client => client.close());
  }

  get selected() { return this.#selected; }
  get choices() { return [...this.#configured, ...this.#added]; }
  get added() { return this.#added; }
  get switching() { return !!this.#attempt; }
  get disabled() { return this.#closed || this.locked() || this.switching || !this.#selected; }

  async #open(choice: SolverChoice, signal: AbortSignal) {
    const client = await choice.open(signal);
    if (!client) throw new Error(`${choice.name} did not return solver information.`);
    if (signal.aborted) { client.close(); signal.throwIfAborted(); }
    return client;
  }

  async add(name: string, address: string, signal: AbortSignal) {
    name = name.trim();
    if (!name || name.length > 48) throw new Error('Enter a name of up to 48 characters.');
    const choice = this.services.service(name, address.trim());
    if (this.choices.some(item => item.address === choice.address || item.name.toLowerCase() === name.toLowerCase()))
      throw new Error('That solver name or address is already in use.');
    await this.#switch(choice, signal);
    this.#added = [...this.#added, choice];
  }

  remove(choice: SolverChoice) {
    if (!this.disabled && this.#selected !== choice) this.#added = this.#added.filter(item => item !== choice);
  }

  async select(choice: SolverChoice) {
    if (this.#selected === choice) return;
    if (!this.choices.includes(choice)) throw new Error('Unknown solver.');
    await this.#switch(choice);
  }

  async #switch(choice: SolverChoice, cancel?: AbortSignal) {
    if (this.disabled) throw new Error('Wait for the current operation to finish.');
    const attempt = this.#attempt = new AbortController();
    const signal = AbortSignal.any([attempt.signal, AbortSignal.timeout(8_000), ...cancel ? [cancel] : []]);
    try {
      const client = await this.#open(choice, signal);
      if (signal.aborted || this.locked() || this.#closed) {
        client.close();
        signal.throwIfAborted();
        throw new Error('The case is busy. Select the solver again.');
      }
      this.#selected = choice;
      this.connection.adopt(client);
    } finally { this.#attempt = undefined; }
  }

  dispose() {
    this.#closed = true;
    this.#attempt?.abort();
    this.connection.dispose();
  }
}
