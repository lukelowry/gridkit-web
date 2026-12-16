import { derivedOutput } from './derived.js';

export const comparisonLabel = (solver: string, reference: string) => solver + ' vs. ' + reference;

export const errorMeasures = {
  signed: { label: 'Signed error', menu: 'Signed' },
  absolute: { label: 'Absolute error', menu: 'Absolute' },
  relative: { label: 'Relative error', menu: 'Relative (%)' },
  margin: { label: 'Tolerance margin', menu: 'Tolerance margin' },
} as const;
export type ErrorMeasure = keyof typeof errorMeasures;

export type Origin = { readonly solver: string; readonly collection: string; readonly output: string; readonly unit: string } & (
  | { readonly kind: 'solver' }
  | { readonly kind: 'error'; readonly reference: string; readonly anchor: string | null; readonly measure: ErrorMeasure }
);

/** The mapping key pins endpoint identities. The suffix after ~ remains the ordinary time basis. */
export function originName(origin: Origin) {
  const { kind, solver, collection, output, unit } = origin;
  const key = [kind, solver, collection, output, unit];
  if (origin.kind === 'error') return encode([...key, origin.reference, origin.anchor, origin.measure]);
  return encode(key);
}
const encode = (parts: readonly (string | null)[]) => '@' + encodeURIComponent(JSON.stringify(parts)).replaceAll('~', '%7E');
export function originOf(name: string): Origin | undefined {
  if (!name.startsWith('@')) return;
  try {
    const key = JSON.parse(decodeURIComponent(name.slice(1)));
    if (!Array.isArray(key)) return;
    const [kind, solver, collection, output, unit, reference, anchor, measure] = key;
    if (![solver, collection, output, unit].every(item => typeof item === 'string')) return;
    if (kind === 'solver' && key.length === 5) return { kind, solver, collection, output, unit };
    if (kind === 'error' && key.length === 8 && typeof reference === 'string' &&
        (anchor === null || typeof anchor === 'string') && typeof measure === 'string' && Object.hasOwn(errorMeasures, measure))
      return { kind, solver, collection, output, unit, reference, anchor, measure: measure as ErrorMeasure };
  } catch { return; }
}

const sources = { params: 'Parameters', state: 'State', partition: 'Partition', mon: 'Monitor', derived: 'Derived', error: 'Error' } as const;
export const signalSources = ['Case', ...Object.values(sources)] as const;
export const signalName = (id: string) => id.slice(id.indexOf('.') + 1);
export function signalLabel(id: string, unit?: string, compact = false) {
  if (id === 'partition.name') return 'Partition';
  const name = signalName(id), derived = derivedOutput(name);
  const pinned = originOf(name);
  if (pinned) return pinned.output;
  return derived ? `${compact ? derived.symbol : derived.label} (${unit ?? derived.unit})` : name;
}
export function signalSource(id: string) {
  const dot = id.indexOf('.');
  if (dot < 0) return 'Case';
  const prefix = id.slice(0, dot);
  return Object.hasOwn(sources, prefix) ? sources[prefix as keyof typeof sources] : 'Case';
}
const prefix = (output: string) => derivedOutput(output) ? 'derived.' : 'mon.';
export const sampledField = (output: string) => prefix(output) + output;
export const pinnedField = (origin: Origin) => (origin.kind === 'error' ? 'error.' : prefix(origin.output)) + originName(origin);
export function pinnedName(id: string) {
  const name = sampledName(id);
  return name?.startsWith('@') ? name : null;
}
/** The sampled output and any measure suffix, as read from a recording. */
export function sampledName(id: string) {
  const source = signalSource(id);
  return source === 'Monitor' || source === 'Derived' || source === 'Error' ? signalName(id) : null;
}

/** Derived fields become selectable only when this run has produced them for the target. */
export function signalAvailable(id: string, outputs: ReadonlySet<string> | undefined) {
  return signalSource(id) !== 'Derived' || !!pinnedName(id) || !!outputs?.has(signalName(id));
}
