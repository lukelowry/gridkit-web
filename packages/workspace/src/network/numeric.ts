import { elementFields, type State, type CaseDocument, type ElementTarget } from 'formats';
import { recognize } from './marks.js';

export type NumericConstraint = 'nonnegative' | 'fraction';

export function numericConstraint(option: string): NumericConstraint | undefined {
  if (option === 'radius' || option === 'width' || option.endsWith('.size')) return 'nonnegative';
  if (option === 'glow.opacity' || option === 'blend' || option.startsWith('blend.') || option.endsWith('.at')) return 'fraction';
}

export function numericIssue(value: unknown, constraint?: NumericConstraint): string | null {
  if (!constraint || value == null) return null;
  const valid = (value: number) => Number.isFinite(value) && value >= 0 && (constraint !== 'fraction' || value <= 1);
  const requirement = constraint === 'fraction' ? 'between 0 and 1' : 'at least 0';
  if (typeof value === 'number') return valid(value) ? null : `Output value must be ${requirement}.`;
  const preset = recognize(value);
  if (preset.kind === 'units') return numericIssue(preset.value, constraint);
  if (preset.kind === 'scale' && Array.isArray(preset.range)) return preset.range.every(value => typeof value === 'number' && valid(value)) ? null : `Output range must be ${requirement}.`;
  return null;
}

function* column(document: CaseDocument, target: ElementTarget, field: string, state: State | null, limit: number) {
  const { collection } = target;
  const key = field.startsWith('state.') ? field.slice(6) : null;
  for (const index of document.indices(target, 0, limit)) {
    yield key === null ? elementFields(document.rowAt(collection, index))[field] : state?.read({ collection, index })?.[key];
  }
}

export function categoryExamples(document: CaseDocument, target: ElementTarget, field: string, state: State | null = null): (string | number)[] {
  const values = new Set<string | number>();
  for (const value of column(document, target, field, state, 512)) {
    if (typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)) values.add(value);
    if (values.size === 8) break;
  }
  return [...values];
}

/** Read a case column only when pinning its range, away from the rendering thread. */
export function columnExtent(document: CaseDocument, target: ElementTarget, field: string, state: State | null, magnitude: boolean) {
  let lo = Infinity, hi = -Infinity;
  for (const value of column(document, target, field, state, document.size)) {
    if (typeof value !== 'number' || !Number.isFinite(value)) continue;
    const n = magnitude ? Math.abs(value) : value;
    lo = Math.min(lo, n);
    hi = Math.max(hi, n);
  }
  return lo <= hi ? [lo, hi] as const : null;
}
