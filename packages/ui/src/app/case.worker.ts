import type { RunValues } from '../simulation/values.svelte.js';
import { collections, parseState, stateFields, stateIssues, targetOf, type State, type CaseDocument, targetKey } from '@gridkit/library';
import { catalogOf, indexFile } from '@gridkit/library/case-file';
import { compileRun } from '../simulation/compile.js';
import { editableEvent, monitoredOutputs, studyIssues, studyTargets, type CaseFile } from '@gridkit/library/gridkit';
import { Models } from '@gridkit/library/models';
import { drawingOf } from '../mappings/defaults.js';
import { fieldsOf, isGeographic, stateColumns as renderStateColumns, tableColumns, tableCounts, tableOf, tableRows } from '../rendering/data.js';
import { entriesOf, entryOf, labelOf, type Entry } from '../domain/entries.js';
import { classesOf, columns, entryColumns, tableSource } from '../table/rows.js';
import { modelColumns, stateColumns, monitorColumns } from '../table/columns.js';
import { batchSize, type Request, type CaseSummary, type TableRead } from './case-queries.js';

let document: CaseDocument;
let revision = 0;
let state: { id: number; value: State } | undefined;
let frame: RunValues | null = null;
function* members() {
  for (const collection of collections) for (const row of document.rows(collection))
    yield { collection, class: targetOf(row).class ?? 'Signal', name: String(row.value.name ?? '') };
}
const groups = new Map<string, readonly Entry[]>();
let lastTable: { key: string; source: ReturnType<typeof tableSource> } | undefined;
let lastColumns: { key: string; columns: ReturnType<typeof tableColumns> } | undefined;
let file: CaseFile | undefined;

let targets: ReturnType<typeof studyTargets> | undefined;
const eventTables = new Map<'buses' | 'branches', ReturnType<typeof tableSource>>();

function summary(): CaseSummary {
  return { classes: classesOf(members()), monitored: monitoredOutputs(document), counts: tableCounts(document), geographic: isGeographic(document),
    drawing: { network: drawingOf(document, 'network'), geographic: drawingOf(document, 'geographic') } };
}
function table(read: TableRead) {
  if (read.name === 'events') {
    let source = eventTables.get(read.group);
    if (!source) {
      targets ??= studyTargets(document);
      const entries = [...targets[read.group].values()].map(labelOf);
      source = tableSource(entries, entryColumns);
      eventTables.set(read.group, source);
    }
    return source;
  }
  const key = JSON.stringify([read.name, read.target, read.keys, read.state]);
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
      : [...stateColumns(document, state && state.id === read.state ? state.value : null)(target), ...monitorColumns(document, frame, target)])];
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
    const opened = indexFile(await file.text(), models ? new Models(models) : null);
    document = opened.document;
    for (const offsets of Object.values(opened.index.offsets)) transfer.push(offsets.buffer);
    return { index: opened.index, summary: summary() };
  }
  if (request.kind === 'models') {
    const models = request.args.models;
    document = document.withModels(models ? new Models(models) : null);
    targets = undefined; eventTables.clear();
    groups.clear(); lastTable = undefined; lastColumns = undefined;
    revision = version;
    return { catalog: catalogOf(document), summary: summary() };
  }
  if (request.kind === 'file') {
    if (file?.name !== request.args.name) throw new Error('This compiled case has expired.');
    return file.open();
  }
  if (version !== revision) throw new DOMException('Case catalog changed.', 'AbortError');
  switch (request.kind) {
    case 'columns': {
      const { table, names, offset } = request.args;
      const chosen = request.args.state, key = JSON.stringify([table, names, chosen]);
      if (chosen !== undefined && state?.id !== chosen) throw new Error('The selected state changed.');
      if (lastColumns?.key !== key) lastColumns = { key, columns: chosen === undefined ? tableColumns(document, table, new Set(names))
        : renderStateColumns(document, state!.value, table, new Set(names)) };
      const rows = tableRows(document, table).slice(offset, offset + batchSize);
      const fields = fieldsOf(lastColumns.columns, rows);
      for (const values of Object.values(fields)) if (ArrayBuffer.isView(values)) transfer.push(values.buffer as ArrayBuffer);
      return { ids: rows.map(row => row.ref.id), fields };
    }
    case 'study': {
      const { study } = request.args;
      const { buses, branches } = targets ??= studyTargets(document);
      return { issues: studyIssues(study, targets),
        bus: buses.values().next().value?.ref.id,
        branch: branches.values().next().value?.ref.id,
        selected: (Array.isArray(study.events) ? study.events : []).map(event => editableEvent(event)
          ? (event.type === 'fault_on' || event.type === 'fault_off' ? buses.get(event.bus) : branches.get(event.device))?.ref.id : undefined),
      };
    }
    case 'compile': {
      const compiled = compileRun(document, request.args.wanted);
      file = compiled.file;
      return { name: file.name, channels: compiled.channels, branches: compiled.branches, tables: compiled.tables };
    }
    case 'state': {
      const { id, file } = request.args;
      const value = parseState(await file.text());
      const fields = new Map([...document.targets, ...collections.map(collection => ({ collection }))]
        .map(target => [targetKey(target), stateFields(document, value, target)] as const));
      if (!state || state.id <= id) { state = { id, value }; lastTable = undefined; }
      return { state: value, fields, issues: stateIssues(document, value).map(issue => issue.message) };
    }
    case 'frame': {
      frame = request.args.frame;
      lastTable = undefined;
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

self.onmessage = async (event: MessageEvent<{ request: Request; revision: number }>) => {
  const port = event.ports[0]!, transfer: Transferable[] = [];
  try {
    const value = await answer(event.data.request, event.data.revision, transfer);
    port.postMessage({ value }, transfer);
  } catch (cause) {
    port.postMessage({ error: cause instanceof Error ? cause.message : String(cause) });
  } finally { port.close(); }
};
