import { elementFields, type State, type CaseDocument, type ElementTarget } from 'formats';
import { recognize } from './marks.js';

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
  const { collection } = target;
  const key = field.startsWith('state.') ? field.slice(6) : null;
  for (const index of document.indices(target, 0, 512)) {
    const value = key === null ? elementFields(document.rowAt(collection, index))[field] : state?.read({ collection, index })?.[key];
    if (typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)) values.add(value);
    if (values.size === 8) break;
  }
  return [...values];
}
