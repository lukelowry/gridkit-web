import type { CaseDocument, FieldInfo } from 'formats';
import { marks, type Mark } from './marks.js';

const own = 'class.', connected = 'devices.';
/** The class that a signal says whether each element is of; null for any other signal. */
export const classOf = (id: string) => id.startsWith(own) ? id.slice(own.length) : null;

/**
 * What a case says of the classes of a mark's elements: the class of each and whether it is each one, where they are of several, and
 * whether each bus has a device of a class.
 */
export function classFields(document: CaseDocument, mark: Mark): FieldInfo[] {
  const total = document.count(marks[mark].target), presence = { present: total, total }, joining = [...document.ends.keys()];
  const kinds = mark === 'buses' ? document.targets.flatMap(({ collection, class: kind }) => collection === 'buses' && kind ? [kind] : []) : joining;
  const flags = (source: string, kinds: readonly string[]) => kinds.toSorted().map((kind): FieldInfo =>
    ({ id: source + kind, label: document.models.get(kind)?.description ?? kind, kind: 'bool', presence }));
  return [
    ...kinds.length > 1 ? [{ id: 'class', label: 'Class', kind: 'text' as const, categories: kinds.toSorted(), presence }, ...flags(own, kinds)] : [],
    ...mark === 'buses' ? flags(connected, [...document.terminals.keys(), ...joining]) : [],
  ];
}
