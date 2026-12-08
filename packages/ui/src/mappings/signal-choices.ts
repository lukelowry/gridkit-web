import { signalName, signalSource, signalSources } from '../domain/signals.js';
import type { Command } from '../ui/menu.js';

export function signalChoices<T>(items: readonly T[], fieldOf: (item: T) => string, choice: (item: T) => Omit<Command, 'label'>) {
  const groups = new Map<string, Command[]>();
  for (const item of items) {
    const field = fieldOf(item), source = signalSource(field);
    const group = groups.get(source) ?? [];
    group.push({ ...choice(item), label: signalName(field) });
    groups.set(source, group);
  }
  return signalSources.flatMap(label => {
    const items = groups.get(label);
    return items ? [{ label, items }] : [];
  });
}
