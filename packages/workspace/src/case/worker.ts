import { recordedValue, type RunValues } from '../results/values.svelte.js';
import {
  caseFields, caseReader, indexedDocument, readPartition, readState, type FileIndex, Models, studyFormat, collections, indexFile, stateFields, targetKey, targetOf,
  type CaseDocument, type CaseIssue, type State, type StudyTargets,
} from 'solver';
import { sampledName } from '../domain/signals.js';
import { categoryExamples } from '../network/numeric.js';
import { drawingOf } from '../network/defaults.js';
import { fieldsOf, isGeographic, stateColumns as renderStateColumns, tableColumns, tableCounts, tableOf, tableRows, targetOfTable } from '../domain/data.js';
import { entriesOf, entryOf, type Entry, type EntryLabel } from '../domain/entries.js';
import { classesOf, columns, entryColumns, tableSource } from '../table/rows.js';
import { modelColumns, stateColumns } from '../table/columns.js';
import { batchSize, type Answer, type CaseSummary, type InspectedState, type Request, type TableRead } from './protocol.js';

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
    if (!index.bytes.byteLength) return opening ??= source.arrayBuffer().then(buffer => { index.bytes = new Uint8Array(buffer); });
  }
  let issues: { all: CaseIssue[]; byId: Map<string, CaseIssue[]> } | undefined;
  let state: (InspectedState & { values: State }) | undefined;
  let frame: RunValues | null = null;
  let sampleVersion = 0;
  let targets: StudyTargets | undefined;
  const groups = new Map<string, readonly Entry[]>();
  const eventTables = new Map<'buses' | 'branches', ReturnType<typeof tableSource>>();
  let lastTable: { key: string; source: ReturnType<typeof tableSource> } | undefined;
  let lastColumns: { key: string; columns: ReturnType<typeof tableColumns> } | undefined;

  function table(read: TableRead) {
    if (read.name === 'events') {
      let source = eventTables.get(read.group);
      if (!source) {
        const bus = read.group === 'buses', collection = bus ? 'buses' : 'devices', kind = bus ? 'Bus' : 'Branch';
        const keys = index.keys[collection];
        const entries = Array.from(keys.classes.get(kind) ?? [], (i): EntryLabel => ({
          collection, class: kind, id: keys.ids[i]!, name: index.names[collection][i] ?? '', label: String(keys.nativeIds[i]),
        }));
        source = tableSource(entries, entryColumns);
        eventTables.set(read.group, source);
      }
      return source;
    }
    const sortKey = read.sort?.column != null ? read.keys[read.sort.column] : undefined;
    const dynamic = read.name === 'state' && sortKey && sampledName(sortKey);
    const key = JSON.stringify([read.name, read.target, read.keys, read.state, dynamic ? sampleVersion : null]);
    if (lastTable?.key !== key) {
      const target = read.target, group = target ? targetKey(target) : '';
      let rows = groups.get(group);
      if (!rows) {
        if (target) {
          const table = tableOf(target);
          const candidates = table ? tableRows(document, table) : document.rows(target.collection);
          rows = candidates.filter(row => targetKey(targetOf(row)) === group)
            .map(row => entryOf(document, row));
        } else rows = entriesOf(document);
        groups.set(group, rows);
      }
      const available = !target ? columns : [...entryColumns, ...(read.name === 'model' ? modelColumns(document)(target)
        : stateColumns(state?.id === read.state ? state : null, entry => state?.values.read(document, entry.id))(target))];
      const outputs = frame && targetKey(frame.target) === group ? frame.outputs : [];
      lastTable = { key, source: tableSource(rows, read.keys.map(key => {
        const output = read.name === 'state' && sampledName(key);
        if (output) {
          const slot = outputs.indexOf(output);
          return { read: (entry: Entry) => frame && slot >= 0 ? recordedValue(frame, entry.id, slot) : undefined };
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
      source = file.slice(file.size - index.bytes.byteLength);
      transfer.push(index.bytes.buffer);
      return { index, summary: summaryOf(document, caseReader.monitoredOutputs(document)) };
    }
    if (request.kind === 'issues' || request.kind === 'categories' ||
        ((request.kind === 'window' || request.kind === 'locate') && request.args.name !== 'events')) await loadRows();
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
        await loadRows();
        const { table, names, offset } = request.args;
        const chosen = request.args.state, key = JSON.stringify([table, names, chosen]);
        if (chosen !== undefined && state?.id !== chosen) throw new Error('The selected state changed.');
        if (lastColumns?.key !== key) lastColumns = { key, columns: chosen === undefined ? tableColumns(document, table, new Set(names))
          : renderStateColumns(document, state!.values, state!.fields.get(targetKey(targetOfTable(table))) ?? [], new Set(names)) };
        const rows = tableRows(document, table).slice(offset, offset + batchSize);
        const fields = fieldsOf(lastColumns.columns, rows);
        for (const values of Object.values(fields)) if (ArrayBuffer.isView(values)) transfer.push(values.buffer as ArrayBuffer);
        return { ids: rows.map(row => row.ref.id), fields };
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
          lastTable = undefined;
        }
        return { digest, size, value: inspected };
      }
      case 'elementState': {
        if (request.args.state !== state?.id) throw new DOMException('State changed.', 'AbortError');
        return state.values.read(document, request.args.id);
      }
      case 'categories': {
        const { state: id, target, field } = request.args;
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
