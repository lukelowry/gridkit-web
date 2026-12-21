import { signalSource, signalSources } from './signals.js';

export function signalChoices<T, Choice>(items: Iterable<T>, fieldOf: (item: T) => string, choice: (item: T, source: string) => Choice) {
  const groups = new Map<string, Choice[]>();
  for (const item of items) {
    const source = signalSource(fieldOf(item));
    let group = groups.get(source);
    if (!group) groups.set(source, group = []);
    group.push(choice(item, source));
  }
  return signalSources.flatMap(label => {
    const items = groups.get(label);
    return items ? [{ label, items }] : [];
  });
}
