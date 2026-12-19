import { recordedValue, type RunValues } from '../results/values.svelte.js';
import {
  caseFields, caseReader, Models, studyFormat, collections, indexFile, stateFields, stateOf, targetKey, targetOf,
  type CaseDocument, type CaseIssue, type State, type StateReader, type StudyTargets,
} from 'solver';
import { decodeInput } from 'solver/messagepack';
import { isPacked } from 'solver/filenames';
import { fileTag, type StudyInputKind } from '../study/inputs.js';
import { sampledName } from '../domain/signals.js';
import { categoryExamples } from '../network/numeric.js';
import { drawingOf } from '../network/defaults.js';
import { fieldsOf, isGeographic, stateColumns as renderStateColumns, tableColumns, tableCounts, tableOf, tableRows, targetOfTable } from '../domain/data.js';
import { entriesOf, entryOf, labelOf, type Entry } from '../domain/entries.js';
import { classesOf, columns, entryColumns, tableSource } from '../table/rows.js';
import { modelColumns, stateColumns } from '../table/columns.js';
import { batchSize, type Answer, type CaseSummary, type InspectedState, type Request, type TableRead } from './protocol.js';

/** What the case's worker reads of `document`'s every row, once, for the page to keep. */
export function summaryOf(document: CaseDocument, monitored: CaseSummary['monitored']): CaseSummary {
  function* members() {
    for (const collection of collections) for (const row of document.rows(collection)) {
      yield { collection, class: targetOf(row).class ?? 'Signal', name: String(row.value.name ?? '') };
    }
  }
  const classes = classesOf(members());
  return { classes, monitored, counts: tableCounts(document), geographic: isGeographic(document),
    drawing: { network: drawingOf(document, 'network'), geographic: drawingOf(document, 'geographic') } };
}

/** `values`, the state the page knows as `id`, read against `document`: each target's fields of it, and where it would not start the case. */
export function inspectState(reader: StateReader, document: CaseDocument, values: State, id: number): InspectedState {
  const fields = new Map([...document.targets, ...collections.map(collection => ({ collection }))]
    .map(target => [targetKey(target), stateFields(document, values, target)] as const));
  return { id, offline: reader.offlineDevices(values), fields, issues: reader.issues(document, values).map(issue => issue.message) };
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const sourceOf = (file: File, bytes: Uint8Array<ArrayBuffer>) => isPacked(file.name) ? bytes : utf8.decode(bytes);

/** Where a case's worker hears its page: the worker's own scope, or a port to it in the page's thread. */
interface Endpoint { onmessage: ((event: MessageEvent<Request>) => unknown) | null }

/** A case's worker: opens the case its page sends, then answers each request about it on the port that came with the request. */
export function serveCase(scope: Endpoint) {
  const { schedule } = studyFormat;
  let document: CaseDocument;
  // GridKit takes JSON for these two inputs. Retain only the current decoded values until a solver needs them.
  const inputs = new Map<StudyInputKind, { tag: string; value: unknown }>();
  async function input(kind: StudyInputKind, file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const value = decodeInput(sourceOf(file, bytes), kind);
    return { tag: await fileTag(bytes), value };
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
        targets ??= schedule.targets(document);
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
        : stateColumns(state?.id === read.state ? state : null, entry => {
          const row = document.get(entry); return state && row && stateOf(state.values, row);
        })(target))];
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
      const source = sourceOf(file, new Uint8Array(await file.arrayBuffer()));
      const opened = indexFile(caseReader, source, new Models(models));
      const name = `${await fileTag(opened.index.bytes)}.case.msgpack`;
      transfer.push(opened.index.bytes.buffer);
      document = opened.document;
      issues = undefined;
      for (const offsets of Object.values(opened.index.offsets)) transfer.push(offsets.buffer);
      return { index: opened.index, name, summary: summaryOf(document, caseReader.monitoredOutputs(document)) };
    }
    switch (request.kind) {
      case 'models': {
        const next = document.withModels(new Models(request.args.models));
        const fields = caseFields(next), monitored = caseReader.monitoredOutputs(next);
        const inspected = state && inspectState(caseReader.state, next, state.values, state.id);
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
      case 'schedule': {
        const { study } = request.args;
        const { buses, branches } = targets ??= schedule.targets(document);
        return { ...schedule.check(study, targets),
          bus: buses.values().next().value?.ref.id,
          branch: branches.values().next().value?.ref.id,
        };
      }
      case 'json': {
        const { kind, tag, file } = request.args;
        const current = inputs.get(kind);
        // A run may still need its original selection after the user opens another file.
        const value = current?.tag === tag ? current.value : decodeInput(new Uint8Array(await file.arrayBuffer()), kind);
        return new Blob([JSON.stringify(value)], { type: 'application/json' });
      }
      case 'partition': {
        const { tag, value } = await input('partition', request.args.file);
        const partition = caseReader.parsePartition(value, document);
        inputs.set('partition', { tag, value });
        transfer.push(partition.group.buffer as ArrayBuffer);
        return { tag, value: partition };
      }
      case 'state': {
        const { id, file } = request.args;
        const { tag, value } = await input('state', file);
        const values = caseReader.state.parse(value);
        const inspected = inspectState(caseReader.state, document, values, id);
        if (!state || state.id <= id) {
          inputs.set('state', { tag, value: values });
          state = { ...inspected, values };
          lastTable = undefined;
        }
        return { tag, value: inspected };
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
      const value = await answer(data, transfer);
      port!.postMessage({ value } satisfies Answer, transfer);
    } catch (cause) {
      const { name = 'Error', message = String(cause) } = cause instanceof Error ? cause : {};
      port!.postMessage({ error: { name, message } } satisfies Answer);
    } finally { port!.close(); }
  };
}
