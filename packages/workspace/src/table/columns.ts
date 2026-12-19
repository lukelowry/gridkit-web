import { pinnedName, sampledName, signalName, signalSource } from '../domain/signals.js';
import { type JsonObject, targetKey, type CaseDocument, type ElementTarget, type FieldInfo } from 'formats';
import type { InspectedState } from '../case/protocol.js';
import { derivedOutput } from '../domain/derived.js';
import { monitorFields } from '../simulation/sampled.js';
import { entryOf, type TableEntry } from '../domain/entries.js';
import { recordedValue, type RunValues } from '../results/values.svelte.js';
import type { Columns, ElementColumn } from './rows.js';

/** A field's column, headed by its own name: numbers at six significant digits, connections by number. */
const fieldColumn = (field: FieldInfo, group: string, read: (entry: TableEntry) => unknown): ElementColumn => ({
  field, key: field.id, label: signalName(field.id), group, width: 136, read,
  numeric: field.kind === 'number' || field.kind === 'reference', ...field.kind === 'number' && { precision: 6 },
});

/** `columns` of each class, built once. */
function byClass(columns: Columns): Columns {
  const kept = new Map<string, readonly ElementColumn[]>();
  return target => {
    const key = targetKey(target);
    let found = kept.get(key);
    if (!found) kept.set(key, found = columns(target));
    return found;
  };
}

const caseGroups = [['ports.', 'Connections'], ['params.', 'Parameters']] as const;
/**
 * The Model table: what the case gives each element of a class, its connections by number, then its parameters, in its model's
 * order.
 */
export const modelColumns = (document: CaseDocument): Columns => byClass(target => caseGroups.flatMap(([prefix, group]) =>
  document.fields(target).filter(field => field.id.startsWith(prefix)).map(field => fieldColumn(field, group, entry =>
    entryOf(document, document.rowAt(entry.collection, entry.index)).fields[field.id]))));

/** The State table's own columns: what `state` gives each element of a class, as its model lists it; none without a state. */
export function stateColumns(state: InspectedState | null, values?: (entry: TableEntry) => JsonObject | undefined): Columns {
  let previous: TableEntry | undefined, row: JsonObject | undefined;
  return byClass(target => !state ? [] : (state.fields.get(targetKey(target)) ?? []).map(field => {
    const key = field.id.slice('state.'.length);
    return fieldColumn(field, 'State', entry => {
      if (previous !== entry) {
        row = values?.(entry);
        previous = entry;
      }
      return row?.[key];
    });
  }));
}

/** Recordable outputs are available in Columns before a run; recorded outputs appear by default. */
export function monitorColumns(document: CaseDocument, values: RunValues | null, target: ElementTarget, extra: readonly FieldInfo[] = []): readonly ElementColumn[] {
  const recorded = values && targetKey(values.target) === targetKey(target) ? values : null;
  const fields = [...monitorFields(document)(target).filter(field => sampledName(field.id) !== null), ...extra];
  const byName = new Map(fields.map(field => [signalName(field.id), field]));
  const outputs = new Set([...(recorded?.outputs ?? []), ...byName.keys()]);
  return [...outputs].flatMap((output, index) => {
    const field = byName.get(output);
    if (!field) return [];
    const derived = derivedOutput(output), recordedHere = index < (recorded?.outputs.length ?? 0);
    const column = fieldColumn(field, signalSource(field.id), entry =>
      recordedHere && recorded ? recordedValue(recorded, entry.id, index) : undefined);
    const pinned = !!pinnedName(field.id);
    return [{ ...column, ...derived && { label: derived.label }, ...pinned && { label: field.label }, availableOnly: pinned || !!derived || !recordedHere }];
  });
}
