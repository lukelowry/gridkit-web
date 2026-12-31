import {
  collections, identifierOf, targetKey, type CaseDocument, type ElementRecord, type ElementRef, type ElementTarget, type RowAddress,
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

/** The elements a table lists, each by its place there: those of `target` in file order, or every collection's, one after another. */
export class Places {
  readonly count: number;
  readonly #members: Uint32Array | undefined;
  readonly #parts: readonly { readonly collection: RowAddress['collection']; readonly first: number; readonly count: number }[];
  constructor(private readonly document: CaseDocument, target: ElementTarget | null) {
    let first = 0;
    this.#members = target ? document.members(target) : undefined;
    this.#parts = (target ? [target] : collections.map(collection => ({ collection }))).map(part => {
      const count = document.count(part);
      return { collection: part.collection, first: (first += count) - count, count };
    });
    this.count = first;
  }
  at(place: number): RowAddress {
    const { collection, first } = this.#parts.find(({ first, count }) => place < first + count)!;
    return { collection, index: this.#members ? this.#members[place]! : place - first };
  }
  /** Where element `id` is, or undefined where it is not listed. */
  of(id: string) {
    const address = this.document.address(id), part = address && this.#parts.find(({ collection }) => collection === address.collection);
    if (!part) return;
    const place = this.#members ? this.#members.indexOf(address.index) : part.first + address.index;
    return place < 0 ? undefined : place;
  }
}
/** What a table lists of `target`, or of the whole case, by place. Labels suffice to search and to sort by name. */
export function entriesOf(document: CaseDocument, target: ElementTarget | null = null): EntryLabel[] {
  const places = new Places(document, target);
  return Array.from({ length: places.count }, (_, place) => {
    const { collection, index } = places.at(place);
    return { collection, id: document.ids(collection)[index]!, class: document.classes(collection)[index]!,
      name: document.names(collection)[index] ?? '', label: String(document.identifiers(collection)[index]) };
  });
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
