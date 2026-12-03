import { stateFields, stateOf, targetKey, type CaseDocument, type ElementTarget, type FieldInfo, type State } from '@gridkit/library';
import type { Entry } from '../domain/entries.js';
import type { RunValues } from '../simulation/values.svelte.js';
import type { Columns, ElementColumn } from './rows.js';

/** A field's column, headed by its own name: numbers at six significant digits, connections by number. */
const fieldColumn = (field: FieldInfo, group: string, read: (entry: Entry) => unknown): ElementColumn => ({
  key: field.id, label: field.id.slice(field.id.indexOf('.') + 1), group, width: 136, read,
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
 * The Parameters table: what the case gives each element of a class, its connections by number, then its parameters, in its
 * model's order.
 */
export const parameterColumns = (document: CaseDocument): Columns => byClass(target => caseGroups.flatMap(([prefix, group]) =>
  document.fields(target).filter(field => field.id.startsWith(prefix)).map(field => fieldColumn(field, group, entry => entry.fields[field.id]))));

/** The State table's own columns: what `state` gives each element of a class, as its model lists it; none without a state. */
export const stateColumns = (document: CaseDocument, state: State | null): Columns => byClass(target => !state ? [] :
  stateFields(document, state, target).map(field => {
    const key = field.id.slice('state.'.length);
    return fieldColumn(field, 'State', entry => { const row = document.get(entry); return row && stateOf(state, row)?.[key]; });
  }));

/** What a run recorded of a class at the time shown, in the State table: each output it records, in full precision. */
export function simulationColumns(values: RunValues | null, target: ElementTarget): readonly ElementColumn[] {
  if (!values || targetKey(values.target) !== targetKey(target)) return [];
  return values.outputs.map((output, index) => ({ key: `simulation.${output}`, label: output, group: 'Simulation', width: 136,
    numeric: true, precision: 6, read: entry => values.value(entry.id, index) }));
}
