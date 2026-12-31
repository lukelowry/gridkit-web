import {
  CaseDocument, caseIssues, collections, indexCase, indexPartition, indexState, Models, readInput, stateFields, targetKey,
  type CaseIssue, type Connection, type ElementRef, type ElementTarget, type FieldInfo, type FileIndex, type Model, type State,
} from 'formats';
import { expose, transfer, type Port } from 'rpc';
import type { TableSort, TableSource } from 'ui';
import { batchSize, caseColumns, stateColumns, type Batch } from './columns.js';
import { entriesOf, type TableEntry } from './entries.js';
import { tableSource } from './rows.js';
import { sampledName } from './signals.js';
import { targetOfTable } from './tables.js';
import { recordedValue, type RunValues } from './values.js';

/** What the page reads of a state; its values stay in the worker. */
export interface ReadState {
  readonly offline: readonly string[];
  readonly issues: readonly string[];
  /** The fields it gives each target, by key. */
  readonly fields: ReadonlyMap<string, readonly FieldInfo[]>;
}
/** The rows a table lists, and the signals its columns show. */
export interface TableRead { readonly target: ElementTarget | null; readonly keys: readonly string[]; readonly state: number | null }
/** What a table shows, with the rows to find among them. */
interface Query { readonly query: string; readonly sort: TableSort | null }

function caseWorker() {
  let document: CaseDocument, index: FileIndex, source: Blob;
  let loading: Promise<void> | undefined;
  let issues: { all: CaseIssue[]; byId: Map<string, CaseIssue[]> } | undefined;
  let state: { readonly id: number; readonly values: State; readonly fields: ReadState['fields'] } | undefined;
  let frame: RunValues | null = null, frames = 0;
  const entries = new Map<string, readonly TableEntry[]>();
  const tables = new Map<string, { readonly source: TableSource; readonly frame: number }>();

  // The file's bytes go to the page as the case opens, and are read again only where the rows themselves are.
  const rows = () => index.bytes.byteLength ? undefined : loading ??= source.arrayBuffer()
    .then(buffer => { index.bytes = new Uint8Array(buffer); }).finally(() => { loading = undefined; });
  function inspect(values: State): ReadState {
    const targets = [...document.targets, ...collections.map(collection => ({ collection }))];
    return { offline: values.offline, issues: values.issues, fields: new Map(targets.map(target => [targetKey(target), stateFields(document, values, target)])) };
  }
  function chosen(id: number) {
    if (state?.id !== id) throw new DOMException('The state changed.', 'AbortError');
    return state;
  }

  /** What a table reads of each entry for the signal `key`. */
  function reader(key: string): (entry: TableEntry) => unknown {
    if (key === 'name' || key === 'class') return entry => entry[key];
    const output = sampledName(key);
    if (output !== null) {
      const slot = frame ? frame.outputs.indexOf(output) : -1;
      return entry => frame && slot >= 0 ? recordedValue(frame, entry.id, slot) : undefined;
    }
    if (key.startsWith('state.')) return entry => stateRow(entry)?.[key.slice('state.'.length)];
    const readers = new Map(collections.map(collection => [collection, document.reader(collection, key)]));
    const read = (entry: TableEntry) => readers.get(entry.collection)!(entry.index);
    // A connection reads as the number of what it connects to.
    return key.startsWith('ports.') ? entry => { const end = read(entry) as Connection | undefined; return end === undefined ? undefined : document.number(end); } : read;
  }
  // A row's cells are read one after another: its state is decoded once for all of them.
  let decoded: { readonly entry: TableEntry; readonly row: ReturnType<State['read']> } | undefined;
  function stateRow(entry: TableEntry) {
    if (decoded?.entry !== entry) decoded = { entry, row: state?.values.read(entry) };
    return decoded.row;
  }

  function table({ target, keys, state: id }: TableRead, sort: TableSort | null) {
    if (id !== null) chosen(id);
    const key = JSON.stringify([target, keys, id]), known = tables.get(key);
    // Sorted by what a run records, the rows are sorted again at each time shown.
    const moving = sort?.column != null && sampledName(keys[sort.column]!) !== null;
    if (known && (!moving || known.frame === frames)) return known.source;
    const group = target ? targetKey(target) : '';
    let own = entries.get(group);
    if (!own) entries.set(group, own = entriesOf(document, target));
    const source = tableSource(own, keys.map(reader));
    if (tables.size >= 4) tables.delete(tables.keys().next().value!);
    tables.set(key, { source, frame: frames });
    return source;
  }
  async function listed(read: TableRead, sort: TableSort | null) {
    if (read.keys.some(key => key !== 'name' && key !== 'class' && !key.startsWith('state.') && sampledName(key) === null)) await rows();
    return table(read, sort);
  }

  /** What `field` holds of up to `limit` elements of `target`. */
  async function values(target: ElementTarget, field: string, id: number | null, limit = Infinity) {
    const { collection } = target, state = id === null ? undefined : chosen(id).values;
    if (!state) await rows();
    const key = field.slice('state.'.length), read = state ? (index: number) => state.read({ collection, index })?.[key] : document.reader(collection, field);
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
      issues = decoded = undefined;
      tables.clear();
      if (!state) return;
      const read = inspect(state.values);
      state = { ...state, fields: read.fields };
      return { id: state.id, read };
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
      const { digest, data, value: values } = await readInput(file, bytes => indexState(bytes, document)), read = inspect(values);
      // One asked for later may have opened first.
      if (!state || state.id < id) {
        state = { id, values, fields: read.fields };
        decoded = undefined;
        tables.clear();
      }
      return { digest, data, value: read };
    },
    async openPartition(file: File, _signal?: AbortSignal) {
      const partition = await readInput(file, bytes => indexPartition(bytes, document));
      return transfer(partition, [partition.value.group.buffer]);
    },
    elementState(id: number, ref: ElementRef, _signal?: AbortSignal) { return chosen(id).values.read(document.address(ref.id)); },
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
    /** Shows a run's `values` at `at`: of the same elements and outputs as the last, unless `layout` names others. */
    frame(layout: Pick<RunValues, 'target' | 'rows' | 'outputs'> | null, sample: Pick<RunValues, 'at' | 'values'> | null) {
      if (layout || !sample) tables.clear();
      frames++;
      const { target, rows, outputs } = layout ?? frame ?? {};
      if (sample && !outputs) throw new Error('Missing table layout.');
      frame = sample ? { target: target!, rows: rows!, outputs: outputs!, ...sample } : null;
    },
    async window(read: TableRead, { query, sort }: Query, offset: number, limit: number, _signal?: AbortSignal) {
      return (await listed(read, sort)).window(query, sort, offset, limit);
    },
    async locate(read: TableRead, { query, sort }: Query, id: string, _signal?: AbortSignal) {
      return (await listed(read, sort)).locate!(id, query, sort);
    },
  };
}
export type CaseWorker = ReturnType<typeof caseWorker>;

/** Serves one case, from a worker's own scope or a port: opens the file its page sends, then answers what the page asks of it. */
export function serveCase(port: Port) { expose(port, caseWorker()); }
