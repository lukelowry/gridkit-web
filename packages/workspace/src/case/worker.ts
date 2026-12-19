import { nativePayload } from 'solver/messagepack';
import { recordedValue, type RunValues } from '../results/values.svelte.js';
import {
  caseFields, caseReader, indexedDocument, readPartition, readState, type FileIndex, Models, studyFormat, collections, indexFile, stateFields, targetKey,
  type CaseDocument, type CaseIssue, type ElementTarget, type State, type StudyTargets,
} from 'solver';
import { sampledName } from '../domain/signals.js';
import { categoryExamples } from '../network/numeric.js';
import { drawingOf } from '../network/defaults.js';
import { type Column, fieldsOf, isGeographic, stateColumns as renderStateColumns, tableColumns, tableCounts, targetOfTable } from '../domain/data.js';
import { entriesOf, type TableEntry } from '../domain/entries.js';
import { classesOf, columns, entryColumns, tableSource } from '../table/rows.js';
import { modelColumns, stateColumns } from '../table/columns.js';
import { batchSize, type Answer, type Batch, type CaseSummary, type InspectedState, type Request, type TableRead } from './protocol.js';

/** Only identities and the columns needed for the initial drawing are read at open. */
export function summaryOf(document: CaseDocument, monitored: CaseSummary['monitored']): CaseSummary {
  const index = document.layout;
  const classes = classesOf(collections.flatMap(collection => Array.from(index.keys[collection].classes, ([kind, rows]) =>
    ({ collection, class: kind, count: rows.length, name: rows.some(i => !!index.names[collection][i]) ? 'named' : '' }))));
  return { classes, monitored, counts: tableCounts(document), geographic: isGeographic(document),
    drawing: { network: drawingOf(document, 'network'), geographic: drawingOf(document, 'geographic') } };
}

/** `values`, the state the page knows as `id`, read against `document`: each target's fields of it, and where it would not start the case. */
export function inspectState(document: CaseDocument, values: State, id: number): InspectedState {
  const fields = new Map([...document.targets, ...collections.map(collection => ({ collection }))]
    .map(target => [targetKey(target), stateFields(document, values, target)] as const));
  return { id, offline: values.offline, fields, issues: values.issues };
}

/** Where a case's worker hears its page: the worker's own scope, or a port to it in the page's thread. */
interface Endpoint { onmessage: ((event: MessageEvent<Request>) => unknown) | null }

/** A case's worker: opens the case its page sends, then answers each request about it on the port that came with the request. */
export function serveCase(scope: Endpoint) {
  const { schedule } = studyFormat;
  let document: CaseDocument;
  let index: FileIndex;
  let source: Blob;
  let opening: Promise<void> | undefined;
  function loadRows() {
    if (index.bytes.byteLength) return;
    return opening ??= source.arrayBuffer().then(buffer => { index.bytes = new Uint8Array(buffer); })
      .finally(() => { opening = undefined; });
  }
  let issues: { all: CaseIssue[]; byId: Map<string, CaseIssue[]> } | undefined;
  let state: (InspectedState & { values: State }) | undefined;
  let frame: RunValues | null = null;
  let sampleVersion = 0;
  let targets: StudyTargets | undefined;
  const groups = new Map<string, readonly TableEntry[]>();
  const eventTables = new Map<'buses' | 'branches', ReturnType<typeof tableSource>>();
  let lastTable: { key: string; source: ReturnType<typeof tableSource> } | undefined;
  let lastColumns: { key: string; read: (offset: number) => Batch } | undefined;

  function prepareColumns(table: string, names: string[], selected: typeof state) {
    const target = targetOfTable(table), wanted = new Set(names);
    const { collection } = target, keys = document.layout.keys[collection];
    function batch<T>(columns: Column<T>[], read: (index: number) => T) {
      return (offset: number) => {
        const ids: string[] = [], rows: T[] = [];
        for (const index of document.indices(target, offset, batchSize)) {
          ids.push(keys.ids[index]!);
          rows.push(read(index));
        }
        return { ids, fields: fieldsOf(columns, rows) };
      };
    }
    if (selected) {
      const fields = selected.fields.get(targetKey(target)) ?? [];
      return batch(renderStateColumns(fields, wanted), index => selected.values.read({ collection, index }));
    }
    return batch(tableColumns(document, table, wanted), index => document.rowAt(collection, index));
  }

  function entries(target: ElementTarget | null) {
    const key = target ? targetKey(target) : '';
    let rows = groups.get(key);
    if (!rows) groups.set(key, rows = entriesOf(document, target));
    return rows;
  }

  function table(read: TableRead) {
    if (read.name === 'events') {
      let source = eventTables.get(read.group);
      if (!source) {
        const target: ElementTarget = read.group === 'buses' ? { collection: 'buses', class: 'Bus' } : { collection: 'devices', class: 'Branch' };
        source = tableSource(entries(target), entryColumns);
        eventTables.set(read.group, source);
      }
      return source;
    }
    const sortKey = read.sort?.column != null ? read.keys[read.sort.column] : undefined;
    const dynamic = read.name === 'state' && sortKey && sampledName(sortKey);
    const key = JSON.stringify([read.name, read.target, read.keys, read.state, dynamic ? sampleVersion : null]);
    if (lastTable?.key !== key) {
      const target = read.target, group = target ? targetKey(target) : '';
      const rows = entries(target);
      const available = !target ? columns : [...entryColumns, ...(read.name === 'model' ? modelColumns(document)(target)
        : stateColumns(state?.id === read.state ? state : null, entry => state?.values.read(entry))(target))];
      const outputs = frame && targetKey(frame.target) === group ? frame.outputs : [];
      lastTable = { key, source: tableSource(rows, read.keys.map(key => {
        const output = read.name === 'state' && sampledName(key);
        if (output) {
          const slot = outputs.indexOf(output);
          return { read: (entry: TableEntry) => frame && slot >= 0 ? recordedValue(frame, entry.id, slot) : undefined };
        }
        const column = available.find(column => column.key === key);
        if (!column) throw new Error('Unknown model column: ' + key);
        return column;
      })) };
    }
    return lastTable.source;
  }

  async function answer(request: Request, transfer: Transferable[]) {
    if (request.kind === 'open') {
      const { file, models } = request.args;
      index = await indexFile(file);
      document = indexedDocument(caseReader, index, new Models(models));
      source = nativePayload(file, index.bytes.byteLength);
      transfer.push(index.bytes.buffer);
      return { index, summary: summaryOf(document, caseReader.monitoredOutputs(document)) };
    }
    if (request.kind === 'window' || request.kind === 'locate') {
      const read = request.args;
      if (read.name === 'model' && read.target && read.keys.some(key => key !== 'name')) await loadRows();
    }
    switch (request.kind) {
      case 'models': {
        const next = document.withModels(new Models(request.args.models));
        const fields = caseFields(next), monitored = caseReader.monitoredOutputs(next);
        const inspected = state && inspectState(next, state.values, state.id);
        document = next;
        if (state && inspected) state = { ...inspected, values: state.values };
        issues = targets = lastColumns = lastTable = undefined;
        groups.clear();
        eventTables.clear();
        return { fields, monitored, state: inspected };
      }
      case 'issues': {
        if (!issues) {
          await loadRows();
          const all = caseReader.caseIssues(document), byId = new Map<string, CaseIssue[]>();
          for (const issue of all) {
            if (!issue.ref) continue;
            const list = byId.get(issue.ref.id);
            if (list) list.push(issue);
            else byId.set(issue.ref.id, [issue]);
          }
          issues = { all, byId };
        }
        const { id } = request.args;
        return id === undefined ? issues.all : issues.byId.get(id) ?? [];
      }
      case 'columns': {
        const { table, names, offset, state: chosen } = request.args;
        if (chosen === undefined) await loadRows();
        else if (state?.id !== chosen) throw new Error('The selected state changed.');
        const key = JSON.stringify([table, names, chosen]);
        if (lastColumns?.key !== key) lastColumns = { key, read: prepareColumns(table, names, chosen === undefined ? undefined : state) };
        const batch = lastColumns.read(offset);
        for (const values of Object.values(batch.fields)) if (ArrayBuffer.isView(values)) transfer.push(values.buffer as ArrayBuffer);
        return batch;
      }
      case 'schedule': {
        const { study } = request.args;
        const { buses, devices } = index.keys;
        const result = studyFormat.events(study).length
          ? schedule.check(study, targets ??= schedule.targets(document)) : { issues: [], selected: [] };
        return { ...result, bus: buses.ids[buses.classes.get('Bus')?.[0] ?? -1],
          branch: devices.ids[devices.classes.get('Branch')?.[0] ?? -1] };
      }
      case 'partition': {
        const partition = await readPartition(request.args.file, index);
        transfer.push(partition.value.group.buffer);
        return partition;
      }
      case 'state': {
        const { id, file } = request.args;
        const { digest, size, value: values } = await readState(file, index);
        const inspected = inspectState(document, values, id);
        if (!state || state.id <= id) {
          state = { ...inspected, values };
          lastColumns = lastTable = undefined;
        }
        return { digest, size, value: inspected };
      }
      case 'elementState': {
        if (request.args.state !== state?.id) throw new DOMException('State changed.', 'AbortError');
        return state.values.read(document.address(request.args.id));
      }
      case 'categories': {
        const { state: id, target, field } = request.args;
        if (!field.startsWith('state.')) await loadRows();
        if (id !== null && id !== state?.id) throw new DOMException('State changed.', 'AbortError');
        return categoryExamples(document, target, field, id === null ? null : state!.values);
      }
      case 'frame': {
        if (request.args.layout || !request.args.sample) lastTable = undefined;
        sampleVersion++;
        const { layout = frame, sample } = request.args;
        if (sample && !layout) throw new Error('Missing table layout.');
        frame = layout && sample ? { target: layout.target, rows: layout.rows, outputs: layout.outputs, ...sample } : null;
        return;
      }
      case 'window': {
        const read = request.args;
        return table(read).window(read.query, read.sort, read.offset, read.limit);
      }
      case 'locate': {
        const read = request.args;
        return table(read).locate!(read.id, read.query, read.sort);
      }
    }
  }

  scope.onmessage = async ({ data, ports: [port] }) => {
    const transfer: Transferable[] = [];
    try {
      const value = await answer(data, transfer);
      port!.postMessage({ value } satisfies Answer, transfer);
    } catch (cause) {
      const { name = 'Error', message = String(cause) } = cause instanceof Error ? cause : {};
      port!.postMessage({ error: { name, message } } satisfies Answer);
    } finally { port!.close(); }
  };
}
