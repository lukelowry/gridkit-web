import { signalSource, signalSources } from './signals.js';
import type { Command } from '../menu.js';

export function signalChoices<T>(items: Iterable<T>, fieldOf: (item: T) => string, choice: (item: T) => Command) {
  const groups = new Map<string, Command[]>();
  for (const item of items) {
    const source = signalSource(fieldOf(item));
    let group = groups.get(source);
    if (!group) groups.set(source, group = []);
    group.push(choice(item));
  }
  return signalSources.flatMap(label => {
    const items = groups.get(label);
    return items ? [{ label, items }] : [];
  });
}
