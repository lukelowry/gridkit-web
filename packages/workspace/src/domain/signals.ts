import { derivedOutput } from 'solver';

const sources = { params: 'Parameters', state: 'State', partition: 'Partition', mon: 'Monitor', derived: 'Derived' } as const;
export const signalSources = ['Case', ...Object.values(sources)] as const;
export const signalName = (id: string) => id.slice(id.indexOf('.') + 1);
export function signalLabel(id: string, unit?: string, compact = false) {
  if (id === 'partition.name') return 'Partition';
  const name = signalName(id), derived = derivedOutput(name);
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
/** The sampled output and any measure suffix, as read from a recording. */
export function sampledName(id: string) {
  const source = signalSource(id);
  return source === 'Monitor' || source === 'Derived' ? signalName(id) : null;
}

/** Derived fields become selectable only when this run has produced them for the target. */
export function signalAvailable(id: string, outputs: ReadonlySet<string> | undefined) {
  return signalSource(id) !== 'Derived' || !!outputs?.has(signalName(id));
}
