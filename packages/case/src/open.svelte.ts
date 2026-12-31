import {
  CaseDocument, Models, targetKey, type CaseIssue, type ElementRef, type ElementTarget, type FieldInfo, type Input, type JsonObject,
  type NamedFile, type Partition,
} from 'formats';
import { connect } from 'rpc';
import { errorMessage, type TableSource } from 'ui';
import { heldColumns, type Batch } from './columns.js';
import { classesOf } from './entries.js';
import type { RunValues } from './values.js';
import type { CaseWorker, ReadState } from './worker.js';

/** A state read against the case. It follows the case's models, which name and describe its fields. */
export interface OpenState extends Pick<ReadState, 'offline' | 'issues'> {
  fields(target: ElementTarget): readonly FieldInfo[];
  /** What it gives one element. */
  element(ref: ElementRef, signal?: AbortSignal): Promise<JsonObject | undefined>;
}
export interface TableSelection { readonly target: ElementTarget | null; readonly keys: readonly string[]; readonly state: OpenState | null }

/** A case open in its worker: what the page reads of it at once, and what the page asks for. It ends with `close`. */
export class OpenCase {
  #document;
  /** The case, read with the last models given. */
  get document() { return this.#document; }
  /** Whether other models are being read. */
  refreshing = $state(false);
  /** Why the last models given could not be. */
  modelsIssue = $state('');
  readonly classes = $derived.by(() => classesOf(this.#document));
  #models: Models;
  #states = new WeakMap<OpenState, number>();
  #opened = 0;
  /** The state open in the worker, which holds one at a time. */
  #state: { readonly id: number; read: ReadState } | undefined = $state.raw();
  #shown: RunValues['rows'] | undefined;
  #framed: Promise<void> | undefined;

  constructor(document: CaseDocument, /** The case as a solver is given it. */ readonly input: NamedFile, private worker: ReturnType<typeof connect<CaseWorker>>) {
    this.#document = $state.raw(document);
    this.#models = document.models;
  }
  get name() { return this.document.details.name.trim() || 'Untitled'; }

  /** Reads the case again with `models`, keeping its worker and state. */
  async setModels(models: Models) {
    this.#models = models;
    if (this.refreshing) return;
    this.refreshing = true;
    this.modelsIssue = '';
    try {
      while (!this.#document.models.equals(this.#models)) {
        const next = this.#models, state = await this.worker.api.setModels([...next]);
        this.#document = this.#document.withModels(next);
        if (state && state.id === this.#state?.id) this.#state = { ...state };
      }
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') this.modelsIssue = errorMessage(cause, 'Could not load solver models.');
    } finally { this.refreshing = false; }
  }

  async openState(file: File, signal: AbortSignal): Promise<Input<OpenState>> {
    const id = ++this.#opened, { digest, data, value } = await this.worker.api.openState(id, file, signal);
    if (!this.#state || this.#state.id < id) this.#state = { id, read: value };
    const read = () => this.#state?.id === id ? this.#state.read : value;
    const state: OpenState = {
      get offline() { return read().offline; },
      get issues() { return read().issues; },
      fields: target => read().fields.get(targetKey(target)) ?? [],
      element: (ref, signal) => this.worker.api.elementState(id, { collection: ref.collection, id: ref.id }, signal),
    };
    this.#states.set(state, id);
    return { digest, data, value: state };
  }
  openPartition(file: File, signal: AbortSignal): Promise<Input<Partition>> { return this.worker.api.openPartition(file, signal); }
  #id(state: OpenState | null | undefined) { return state ? this.#states.get(state)! : null; }

  /** The fields `names` of a case table's rows from `offset`, of the case or of `state`, as far as they were read at once. */
  async columns(table: string, names: readonly string[], offset: number, signal: AbortSignal, state?: OpenState | null): Promise<Batch> {
    const { api } = this.worker;
    if (state) return api.columns(this.#id(state), table, names, offset, signal);
    const { ids, fields, missing } = heldColumns(this.#document, table, names, offset);
    if (!missing.length) return { ids, fields };
    const batch = await api.columns(null, table, missing, offset, signal);
    return { ids: batch.ids, fields: { ...batch.fields, ...fields } };
  }
  /** The least and greatest `field` over `target`, or how far it goes either way. */
  extent(target: ElementTarget, field: string, { state, magnitude }: { state: OpenState | null; magnitude: boolean }, signal?: AbortSignal) {
    return this.worker.api.extent(this.#held(field, state), target, field, magnitude, signal);
  }
  /** A few of the values `field` takes. */
  examples(target: ElementTarget, field: string, state: OpenState | null, signal?: AbortSignal) {
    return this.worker.api.examples(this.#held(field, state), target, field, signal);
  }
  #held(field: string, state: OpenState | null) { return field.startsWith('state.') ? this.#id(state) : null; }

  /** What is unfinished of the case, or of one element. */
  issues(ref?: ElementRef, signal?: AbortSignal): Promise<readonly CaseIssue[]> {
    return this.worker.api.issues(ref ? { collection: ref.collection, id: ref.id } : null, signal);
  }

  /** Has tables show what a run recorded, as `values`. */
  frame(values: RunValues | null) {
    const layout = values && this.#shown !== values.rows ? { rows: values.rows, target: values.target, outputs: values.outputs } : null;
    this.#shown = values?.rows;
    this.#framed = this.worker.api.frame(layout, values && { at: values.at, values: values.values });
    this.#framed.catch(() => {});
  }
  /** The rows of one class, or of the case, by what `keys` read of each. */
  table({ target, keys, state }: TableSelection): TableSource {
    const { api } = this.worker, read = { target, keys, state: this.#id(state) };
    return {
      window: async (query, sort, offset, limit, signal) => {
        await this.#framed;
        return api.window(read, { query, sort }, offset, limit, signal);
      },
      locate: async (id, query, sort, signal) => {
        await this.#framed;
        return api.locate(read, { query, sort }, id, signal);
      },
    };
  }

  close() { this.worker.close(new DOMException('The case closed.', 'AbortError')); }
}

/** Opens `file` in `worker`, which `serveCase` serves and which ends with the case. */
export async function openCase(file: File, worker: Worker | MessagePort, signal: AbortSignal, models = Models.empty): Promise<OpenCase> {
  const connection = connect<CaseWorker>(worker);
  try {
    const { digest, data, value } = await connection.api.open(file, [...models], signal);
    signal.throwIfAborted();
    return new OpenCase(new CaseDocument(value, models), { name: `${digest}.case.msgpack`, open: () => data }, connection);
  } catch (cause) { connection.close(); throw cause; }
}
