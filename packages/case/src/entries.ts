import {
  collections, identifierOf, targetKey, type CaseDocument, type ElementRecord, type ElementRef, type ElementTarget,
} from 'formats';

/** An element as people find it: its native number or id, its name and its class. */
export interface EntryLabel extends ElementRef {
  readonly label: string;
  readonly name: string;
  readonly class: string;
}

export const collectionLabel = { buses: 'Buses', devices: 'Devices', signals: 'Signals' };

export function labelOf({ ref, value }: ElementRecord): EntryLabel {
  return { ...ref,
    label: String(identifierOf(ref.collection, value)),
    name: typeof value.name === 'string' ? value.name : '',
    class: ref.collection === 'signals' ? 'Signal' : String(value.class),
  };
}
/** An element by its class, and its native number or id. */
export function elementLabel(row: ElementRecord) {
  const { class: kind, label } = labelOf(row);
  return kind + ' ' + label;
}

export interface TableEntry extends EntryLabel { readonly index: number }
/** The elements of `target`, or of the whole case. Labels and file positions suffice to search, sort by name and read a state. */
export function entriesOf(document: CaseDocument, target?: ElementTarget | null): TableEntry[] {
  const entries: TableEntry[] = [];
  for (const { collection, class: kind } of target ? [target] : collections.map(collection => ({ collection }) as ElementTarget)) {
    const ids = document.ids(collection), names = document.names(collection), labels = document.identifiers(collection), first = entries.length;
    const add = (at: number, index: number, kind: string) => {
      entries[at] = { collection, index, class: kind, id: ids[index]!, name: names[index] ?? '', label: String(labels[index]) };
    };
    if (kind !== undefined) for (const index of document.indices({ collection, class: kind })) add(entries.length, index, kind);
    else for (const { class: own } of document.targets.filter(target => target.collection === collection))
      for (const index of document.indices({ collection, class: own! })) add(first + index, index, own!);
  }
  return entries;
}

/** A class of the case, as a list of classes shows it. */
export interface ClassRow {
  readonly key: string; readonly label: string; readonly display: string; readonly count: number; readonly named: boolean;
  readonly collection: ElementRef['collection'];
}
/** The case's classes by name, those of one name told apart by their collection. */
export function classesOf(document: CaseDocument): ClassRow[] {
  const names = new Map<string, number>();
  for (const { class: kind } of document.targets) names.set(kind!, (names.get(kind!) ?? 0) + 1);
  return document.targets.map((target): ClassRow => {
    const { collection } = target, label = target.class!, own = document.names(collection);
    return { key: targetKey(target), label, count: document.count(target), collection, named: [...document.indices(target)].some(index => !!own[index]),
      display: names.get(label)! > 1 ? `${label} (${collectionLabel[collection]})` : label };
  }).sort((a, b) => a.label.localeCompare(b.label));
}

export function sameReference(a: ElementRef | null, b: ElementRef | null): boolean {
  return a === b || (a !== null && b !== null && a.collection === b.collection && a.id === b.id);
}
