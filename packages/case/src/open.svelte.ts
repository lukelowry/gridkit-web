import {
  CaseDocument, Models, stateRow, targetKey, type CaseIssue, type ElementRef, type ElementTarget, type FieldInfo, type Input, type JsonObject,
  type NamedFile, type Partition,
} from 'formats';
import { connect, transfer } from 'rpc';
import { errorMessage, type TableRows } from 'ui';
import { cellReaders, cellText, type CellReader } from './cells.js';
import { heldColumns, type Batch } from './columns.js';
import { classesOf, Places } from './entries.js';
import { sampledName } from './signals.js';
import { recordedValue, type RunValues } from './values.js';
import type { CaseWorker, ReadState } from './worker.js';

/** A state read against the case. It follows the case's models, which name and describe its fields. */
export interface OpenState extends Pick<ReadState, 'offline' | 'issues'> {
  fields(target: ElementTarget): readonly FieldInfo[];
  /** What it gives one element. */
  element(ref: ElementRef): JsonObject | undefined;
}
interface TableSelection {
  readonly target: ElementTarget | null;
  readonly state?: OpenState | null;
  /** What a run recorded at the time shown, and what of it the rows are sorted by, null while that is being read. */
  values?(): RunValues | null;
  ranked?(): RunValues | null;
}
/** The rows of a table read to size a column by, where each has to be decoded. */
const sampled = 256;

/** A case open in its worker: what the page reads of it at once, and what the page asks for. It ends with `close`. */
export class OpenCase {
  #document;
  /** The case, read with the last models given. */
  get document() { return this.#document; }
  /** Whether its worker stopped by itself: what the page holds still shows, and nothing more is read. */
  stopped = $state(false);
  /** Whether other models are being read. */
  refreshing = $state(false);
  /** Why the last models given could not be. */
  modelsIssue = $state('');
  readonly classes = $derived.by(() => classesOf(this.#document));
  #models: Models;
  #states = new WeakMap<OpenState, Pick<ReadState, 'rows'> & { readonly id: number }>();
  #opened = 0;
  /** The state open in the worker, which holds one at a time. */
  #state: { readonly id: number; readonly fields: ReadState['fields'] } | undefined = $state.raw();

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
        if (state && state.id === this.#state?.id) this.#state = state;
      }
    } catch (cause) {
      if ((cause as Error).name !== 'AbortError') this.modelsIssue = errorMessage(cause, 'Could not load solver models.');
    } finally { this.refreshing = false; }
  }

  async openState(file: File, signal: AbortSignal): Promise<Input<OpenState>> {
    const id = ++this.#opened, { digest, data, value } = await this.worker.api.openState(id, file, signal);
    const { offline, issues, fields, rows } = value;
    if (!this.#state || this.#state.id < id) this.#state = { id, fields };
    const state: OpenState = {
      offline, issues,
      fields: target => (this.#state?.id === id ? this.#state.fields : fields).get(targetKey(target)) ?? [],
      element: ref => stateRow(rows, this.#document.address(ref.id)),
    };
    this.#states.set(state, { id, rows });
    return { digest, data, value: state };
  }
  openPartition(file: File, signal: AbortSignal): Promise<Input<Partition>> { return this.worker.api.openPartition(file, signal); }
  #id(state: OpenState | null | undefined) { return state ? this.#states.get(state)!.id : null; }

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

  /** The rows of one class, or of the case. The page reads them itself, and its worker only searches and sorts them. */
  table({ target, state = null, values = () => null, ranked = values }: TableSelection): TableRows {
    const document = this.#document, places = new Places(document, target), all = Uint32Array.from({ length: places.count }, (_, place) => place);
    const { id, rows } = (state && this.#states.get(state)) ?? { id: null, rows: null };
    const reader = cellReaders(document, rows), readers = new Map<string, CellReader>();
    const read = (key: string) => readers.get(key) ?? readers.set(key, reader(key)).get(key)!;
    const idOf = (place: number) => { const { collection, index } = places.at(place); return document.ids(collection)[index]!; };
    const recorded = (from: RunValues | null, output: string) => {
      const slot = from ? from.outputs.indexOf(output) : -1;
      return (place: number) => slot < 0 ? undefined : recordedValue(from!, idOf(place), slot);
    };
    return {
      order: (query, sort, signal) => {
        if (!sort && !query.trim()) return all;
        const output = sort && sampledName(sort.key), from = output === null ? null : ranked();
        if (output !== null && !from) return null;
        const value = output === null ? null : recorded(from, output), column = value && Float64Array.from(all, place => value(place) ?? NaN);
        return this.worker.api.order(transfer({ target, state: id, query, sort, values: column }, column ? [column.buffer] : []), signal);
      },
      place: id => places.of(id),
      row: (place, keys) => {
        const at = places.at(place);
        return { key: idOf(place), label: String(read('id')(at)), cells: keys.map(key => {
          const output = sampledName(key);
          return cellText(output === null ? read(key)(at) : recorded(values(), output)(place));
        }) };
      },
      *texts(key) {
        // Every name is at hand. What has to be decoded is read of a few rows across the class, and a recording not at all.
        if (sampledName(key) !== null) return;
        const step = key === 'id' || key === 'name' || key === 'class' ? 1 : Math.max(1, Math.floor(places.count / sampled));
        for (let place = 0; place < places.count; place += step) yield cellText(read(key)(places.at(place)));
      },
    };
  }

  close() { this.worker.close(new DOMException('The case closed.', 'AbortError')); }
}

/** Opens `file` in `worker`, which `serveCase` serves and which ends with the case. */
export async function openCase(file: File, worker: Worker | MessagePort, signal: AbortSignal, models = Models.empty): Promise<OpenCase> {
  let opened: OpenCase | undefined;
  const connection = connect<CaseWorker>(worker, { failed: () => { if (opened) opened.stopped = true; } });
  try {
    const { digest, data, value } = await connection.api.open(file, [...models], signal);
    signal.throwIfAborted();
    return opened = new OpenCase(new CaseDocument(value, models), { name: `${digest}.case.msgpack`, open: () => data }, connection);
  } catch (cause) { connection.close(); throw cause; }
}
