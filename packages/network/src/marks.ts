import { branchTable } from 'case';
import { branch, type CaseDocument, type ElementTarget } from 'formats';

/**
 * What the network draws, the one on top first: each bus as a marker, over a line for each device that joins two buses. All are drawn
 * by the signals of `target`, as far as their class has them.
 */
export const marks = {
  buses: { name: 'Bus', target: { collection: 'buses' } },
  branches: { name: 'Branch', target: branch.target },
} as const satisfies Record<string, { name: string; target: ElementTarget }>;
export type Mark = keyof typeof marks;
export const markNames = Object.keys(marks) as Mark[];
/** The marks a case can be mapped by. One without branches has only its buses. */
export const marksOf = (document: CaseDocument) => markNames.filter(mark => mark === 'buses' || document.count(marks[mark].target) > 0);
/** What a mark draws: every bus, or every class of device that joins two. */
export const targetsOf = (document: CaseDocument, mark: Mark): readonly ElementTarget[] =>
  mark === 'buses' ? [marks.buses.target] : Array.from(document.ends.keys(), kind => ({ collection: 'devices', class: kind }));
/** The table that holds them all. */
export const tableOfMark = (document: CaseDocument, mark: Mark) => mark === 'buses' ? 'Bus' : branchTable(document);

/** The columns that name the two buses a line joins. */
export const ends = branch.ports.map(port => 'ports.' + port) as [from: string, to: string];
