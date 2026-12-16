import type { RunValues } from '../results/values.svelte.js';
import {
  caseFields, collections, indexFile, Models, stateFields, stateOf, targetKey, targetOf,
  type CaseDocument, type CaseIssue, type NamedFile, type Formats, type State,
} from 'solver';
import { compileRun } from '../study/compile.js';
import { sampledName } from '../domain/signals.js';
import { categoryExamples } from '../network/numeric.js';
import { drawingOf } from '../network/defaults.js';
import { fieldsOf, isGeographic, stateColumns as renderStateColumns, tableColumns, tableCounts, tableOf, tableRows, targetOfTable } from '../domain/data.js';
import { entriesOf, entryOf, labelOf, type Entry } from '../domain/entries.js';
import { classesOf, columns, entryColumns, tableSource } from '../table/rows.js';
import { modelColumns, stateColumns, monitorColumns } from '../table/columns.js';
import { batchSize, type Answer, type CaseSummary, type InspectedState, type Message, type Request, type TableRead } from './protocol.js';

/** What the case's worker reads of `document`'s every row, once, for the page to keep. */
export function summaryOf(document: CaseDocument, monitored: CaseSummary['monitored']): CaseSummary {
  function* members() {
    for (const collection of collections) for (const row of document.rows(collection))
      yield { collection, class: targetOf(row).class ?? 'Signal', name: String(row.value.name ?? '') };
  }
  return { classes: classesOf(members()), monitored, counts: tableCounts(document), geographic: isGeographic(document),
    drawing: { network: drawingOf(document, 'network'), geographic: drawingOf(document, 'geographic') } };
}

/** `values`, the state the page knows as `id`, read against `document`: each target's fields of it, and where it would not start the case. */
export function inspectState(formats: Formats, document: CaseDocument, values: State, id: number): InspectedState {
  const fields = new Map([...document.targets, ...collections.map(collection => ({ collection }))]
    .map(target => [targetKey(target), stateFields(document, values, target)] as const));
  return { id, offline: formats.reader.offlineDevices(values), fields, issues: formats.reader.stateIssues(document, values).map(issue => issue.message) };
}

/** Where a case's worker hears its page: the worker's own scope, or a port to it in the page's thread. */
interface Endpoint { onmessage: ((event: MessageEvent<Message>) => unknown) | null }

/** A case's worker: opens the case its page sends, then answers each request about it on the port that came with the request. */
export function serveCase(scope: Endpoint, formats: Formats) {
  const { reader, study: format } = formats;
  let document: CaseDocument;
  let revision = 0;
  let issues: { all: CaseIssue[]; byId: Map<string, CaseIssue[]> } | undefined;
  let state: (InspectedState & { values: State }) | undefined;
  let frame: RunValues | null = null;
  let sampleVersion = 0;
  let file: NamedFile | undefined;
  let targets: ReturnType<typeof format.targets> | undefined;
  const groups = new Map<string, readonly Entry[]>();
  const eventTables = new Map<'buses' | 'branches', ReturnType<typeof tableSource>>();
  let lastTable: { key: string; source: ReturnType<typeof tableSource> } | undefined;
  let lastColumns: { key: string; columns: ReturnType<typeof tableColumns> } | undefined;

  function table(read: TableRead) {
    if (read.name === 'events') {
      let source = eventTables.get(read.group);
      if (!source) {
        targets ??= format.targets(document);
        const entries = [...targets[read.group].values()].map(labelOf);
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
        : [...stateColumns(state?.id === read.state ? state : null, entry => {
          const row = document.get(entry); return state && row && stateOf(state.values, row);
        })(target), ...monitorColumns(document, frame, target, () => frame)])];
      lastTable = { key, source: tableSource(rows, read.keys.map(key => {
        const column = available.find(column => column.key === key);
        if (!column) throw new Error('Unknown model column: ' + key);
        return column;
      })) };
    }
    return lastTable.source;
  }

  async function answer(request: Request, version: number, transfer: Transferable[]) {
    if (request.kind === 'open') {
      const { file, models } = request.args;
      const opened = indexFile(formats.reader, await file.text(), models ? new Models(models) : null);
      document = opened.document;
      issues = undefined;
      for (const offsets of Object.values(opened.index.offsets)) transfer.push(offsets.buffer);
      return { index: opened.index, summary: summaryOf(document, formats.reader.monitoredOutputs(document)) };
    }
    if (request.kind === 'models') {
      const models = request.args.models;
      document = document.withModels(models ? new Models(models) : null);
      issues = undefined; targets = undefined; eventTables.clear();
      groups.clear(); lastTable = undefined; lastColumns = undefined;
      revision = version;
      return { metadata: caseFields(document), summary: summaryOf(document, formats.reader.monitoredOutputs(document)) };
    }
    if (request.kind === 'file') {
      if (file?.name !== request.args.name) throw new Error('This compiled case has expired.');
      return file.open();
    }
    if (version !== revision) throw new DOMException('Case models changed.', 'AbortError');
    switch (request.kind) {
      case 'issues': {
        if (!issues) {
          const all = reader.caseIssues(document), byId = new Map<string, CaseIssue[]>();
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
        const { table, names, offset } = request.args;
        const chosen = request.args.state, key = JSON.stringify([table, names, chosen]);
        if (chosen !== undefined && state?.id !== chosen) throw new Error('The selected state changed.');
        if (lastColumns?.key !== key) lastColumns = { key, columns: chosen === undefined ? tableColumns(document, table, new Set(names))
          : renderStateColumns(state!.values, state!.fields.get(targetKey(targetOfTable(table))) ?? [], new Set(names)) };
        const rows = tableRows(document, table).slice(offset, offset + batchSize);
        const fields = fieldsOf(lastColumns.columns, rows);
        for (const values of Object.values(fields)) if (ArrayBuffer.isView(values)) transfer.push(values.buffer as ArrayBuffer);
        return { ids: rows.map(row => row.ref.id), fields };
      }
      case 'study': {
        const { study } = request.args;
        const { buses, branches } = targets ??= format.targets(document);
        return { ...format.validate(study, targets),
          bus: buses.values().next().value?.ref.id,
          branch: branches.values().next().value?.ref.id,
        };
      }
      case 'compile': {
        const compiled = compileRun(formats, document, request.args.wanted);
        file = compiled.file;
        return { name: file.name, channels: compiled.channels, branches: compiled.branches, tables: compiled.tables };
      }
      case 'partition': {
        const partition = reader.parsePartition(await request.args.file.text(), document);
        transfer.push(partition.group.buffer as ArrayBuffer);
        return partition;
      }
      case 'state': {
        const { id, file: given } = request.args;
        const values = reader.parseState(await given.text()), inspected = inspectState(formats, document, values, id);
        if (!state || state.id <= id) { state = { ...inspected, values }; lastTable = undefined; }
        return inspected;
      }
      case 'elementState': {
        if (request.args.state !== state?.id) throw new DOMException('State changed.', 'AbortError');
        const row = document.get(request.args.id);
        return row && stateOf(state.values, row);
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
      const value = await answer(data.request, data.revision, transfer);
      port!.postMessage({ value } satisfies Answer, transfer);
    } catch (cause) {
      const { name = 'Error', message = String(cause) } = cause instanceof Error ? cause : {};
      port!.postMessage({ error: { name, message } } satisfies Answer);
    } finally { port!.close(); }
  };
}
