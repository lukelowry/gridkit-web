import { branch, type CaseDocument, type ElementTarget } from 'formats';

/** What the network draws, the one on top first: each bus as a marker, over each branch as a line between its two buses. */
export const marks = {
  buses: { name: 'Bus', table: 'Bus', target: { collection: 'buses' } },
  branches: { name: 'Branch', table: 'Branch', target: branch.target },
} as const satisfies Record<string, { name: string; table: string; target: ElementTarget }>;
export type Mark = keyof typeof marks;
export const markNames = Object.keys(marks) as Mark[];
/** The marks drawn of a case. One without branches has only its buses. */
export const marksOf = (document: CaseDocument) => markNames.filter(mark => mark === 'buses' || document.count(marks[mark].target) > 0);

/** The columns that name the buses a branch joins. */
export const ends = branch.ports.map(port => 'ports.' + port) as [from: string, to: string];
