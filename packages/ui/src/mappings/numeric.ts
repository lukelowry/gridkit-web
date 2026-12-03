import { elementFields, stateOf, type State, type CaseDocument, type ElementTarget } from '@gridkit/library';
import { tables, tableOf } from '../rendering/data.js';
import { recognize } from '../domain/views.js';

export type NumericConstraint = 'nonnegative';

export function numericConstraint(option: string): NumericConstraint | undefined {
  if (option === 'radius' || option === 'width') return 'nonnegative';
}

export function numericIssue(value: unknown, constraint?: NumericConstraint): string | null {
  if (!constraint || value == null) return null;
  const valid = (value: number) => Number.isFinite(value) && value >= 0;
  const requirement = 'at least 0';
  if (typeof value === 'number') return valid(value) ? null : `Output value must be ${requirement}.`;
  const preset = recognize(value);
  if (preset.kind === 'units') return numericIssue(preset.value, constraint);
  if (preset.kind === 'scale' && Array.isArray(preset.range)) return preset.range.every(value => typeof value === 'number' && valid(value)) ? null : `Output range must be ${requirement}.`;
  return null;
}

export function categoryExamples(document: CaseDocument, target: ElementTarget, field: string, state: State | null = null): (string | number)[] {
  const values = new Set<string | number>();
  const table = tableOf(target);
  const rows = table ? tables(document).get(table) ?? [] : document.rows(target.collection);
  let inspected = 0;
  for (const row of rows) {
    if (target.class && row.value.class !== target.class) continue;
    if (++inspected > 512) break;
    const value = state && field.startsWith('state.') ? stateOf(state, row)?.[field.slice(6)] : elementFields(row)[field];
    if (typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)) values.add(value);
    if (values.size === 8) break;
  }
  return [...values];
}
