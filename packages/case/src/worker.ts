import {
  CaseDocument, caseIssues, collections, indexCase, indexPartition, indexState, Models, readInput, stateFields, stateRow, targetKey,
  type CaseIssue, type ElementRef, type ElementTarget, type FieldInfo, type FileIndex, type Model, type State, type StateRows,
} from 'formats';
import { expose, transfer, type Port } from 'rpc';
import type { TableSort } from 'ui';
import { cellReaders, decodes } from './cells.js';
import { batchSize, caseColumns, stateColumns, type Batch } from './columns.js';
import { entriesOf, Places, type EntryLabel } from './entries.js';
import { orderOf } from './rows.js';
import { targetOfTable } from './tables.js';

/** What the page reads of a state. */
export interface ReadState {
  readonly offline: readonly string[];
  readonly issues: readonly string[];
  /** The fields it gives each target, by key. */
  readonly fields: ReadonlyMap<string, readonly FieldInfo[]>;
  readonly rows: StateRows;
}
/** The rows a table lists, those to find among them, and what to sort them by: `values`, by place, where a run recorded it. */
export interface TableOrder {
  readonly target: ElementTarget | null; readonly state: number | null;
  readonly query: string; readonly sort: TableSort | null; readonly values: Float64Array | null;
}

function caseWorker() {
  let document: CaseDocument, index: FileIndex, source: Blob;
  let loading: Promise<void> | undefined;
  let issues: { all: CaseIssue[]; byId: Map<string, CaseIssue[]> } | undefined;
  let state: { readonly id: number; readonly values: State; readonly fields: ReadState['fields'] } | undefined;
  const entries = new Map<string, readonly EntryLabel[]>();

  // The file's bytes go to the page as the case opens, and are read again only where the rows themselves are.
  const rows = () => index.bytes.byteLength ? undefined : loading ??= source.arrayBuffer()
    .then(buffer => { index.bytes = new Uint8Array(buffer); }).finally(() => { loading = undefined; });
  function fieldsOf(values: State): ReadState['fields'] {
    const targets = [...document.targets, ...collections.map(collection => ({ collection }))];
    return new Map(targets.map(target => [targetKey(target), stateFields(document, values, target)]));
  }
  function chosen(id: number) {
    if (state?.id !== id) throw new DOMException('The state changed.', 'AbortError');
    return state;
  }

  /** What `field` holds of up to `limit` elements of `target`. */
  async function values(target: ElementTarget, field: string, id: number | null, limit = Infinity) {
    const { collection } = target, state = id === null ? undefined : chosen(id).values;
    if (!state) await rows();
    const key = field.slice('state.'.length), read = state ? (index: number) => stateRow(state.rows, { collection, index })?.[key] : document.reader(collection, field);
    return function* () { for (const index of document.indices(target, 0, limit)) yield read(index); }();
  }

  return {
    async open(file: File, models: readonly Model[], _signal?: AbortSignal) {
      const read = await readInput(file, indexCase);
      index = read.value;
      source = read.data;
      document = new CaseDocument(index, new Models(models));
      return transfer(read, [index.bytes.buffer]);
    },
    /** Reads the same case with other models, and what the state then gives it. */
    setModels(models: readonly Model[]) {
      document = document.withModels(new Models(models));
      issues = undefined;
      if (!state) return;
      const fields = fieldsOf(state.values);
      state = { ...state, fields };
      return { id: state.id, fields };
    },
    /** What is unfinished of the case, or of one element. */
    async issues(ref?: ElementRef | null, _signal?: AbortSignal): Promise<readonly CaseIssue[]> {
      await rows();
      if (!issues) {
        const all = caseIssues(document), byId = new Map<string, CaseIssue[]>();
        for (const issue of all) if (issue.ref) (byId.get(issue.ref.id) ?? byId.set(issue.ref.id, []).get(issue.ref.id)!).push(issue);
        issues = { all, byId };
      }
      return ref ? issues.byId.get(ref.id) ?? [] : issues.all;
    },
    async openState(id: number, file: File, _signal?: AbortSignal) {
      const { digest, data, value: values } = await readInput(file, bytes => indexState(bytes, document)), fields = fieldsOf(values);
      // One asked for later may have opened first.
      if (!state || state.id < id) state = { id, values, fields };
      const { offline, issues, rows } = values;
      return { digest, data, value: { offline, issues, fields, rows } satisfies ReadState };
    },
    async openPartition(file: File, _signal?: AbortSignal) {
      const partition = await readInput(file, bytes => indexPartition(bytes, document));
      return transfer(partition, [partition.value.group.buffer]);
    },
    async columns(id: number | null, table: string, names: readonly string[], offset: number, _signal?: AbortSignal): Promise<Batch> {
      let batch;
      if (id === null) {
        await rows();
        batch = caseColumns(document, table, names, offset, batchSize);
      } else {
        const { values, fields } = chosen(id);
        batch = stateColumns(document, values, fields.get(targetKey(targetOfTable(table))) ?? [], table, names, offset);
      }
      return transfer(batch, Object.values(batch.fields).flatMap(values => ArrayBuffer.isView(values) ? [values.buffer as ArrayBuffer] : []));
    },
    async extent(id: number | null, target: ElementTarget, field: string, magnitude: boolean, _signal?: AbortSignal) {
      let low = Infinity, high = -Infinity;
      for (const value of await values(target, field, id)) {
        if (typeof value !== 'number' || !Number.isFinite(value)) continue;
        const n = magnitude ? Math.abs(value) : value;
        low = Math.min(low, n);
        high = Math.max(high, n);
      }
      return low <= high ? [low, high] as const : null;
    },
    /** Up to eight values `field` takes, to choose colors for. */
    async examples(id: number | null, target: ElementTarget, field: string, _signal?: AbortSignal) {
      const found = new Set<string | number>();
      for (const value of await values(target, field, id, 512)) {
        if (typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)) found.add(value);
        if (found.size === 8) break;
      }
      return [...found];
    },
    async order({ target, state: id, query, sort, values }: TableOrder, _signal?: AbortSignal) {
      const state = id === null ? null : chosen(id).values.rows;
      if (sort && !values && decodes(sort.key)) await rows();
      const group = target ? targetKey(target) : '', places = new Places(document, target);
      let own = entries.get(group);
      if (!own) entries.set(group, own = entriesOf(document, target));
      const read = !sort || values ? undefined : cellReaders(document, state)(sort.key);
      const order = orderOf(own, query, sort?.dir, values ? place => Number.isNaN(values[place]) ? undefined : values[place] : read && (place => read(places.at(place))));
      return transfer(order, [order.buffer]);
    },
  };
}
export type CaseWorker = ReturnType<typeof caseWorker>;

/** Serves one case, from a worker's own scope or a port: opens the file its page sends, then answers what the page asks of it. */
export function serveCase(port: Port) { expose(port, caseWorker()); }
