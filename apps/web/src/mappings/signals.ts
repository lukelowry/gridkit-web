import { mappingTarget, signalLabel, type MappingRow, type MenuGroups } from 'workspace';

/** What a mapping reads that no run has recorded yet. */
export const monitoredNext = (outputs: readonly string[]) => outputs.map(output => signalLabel(output)).join(', ') + ' on next run';

/** The signals `row` can read, to add its mapping or to change it. */
export function signalGroups(row: MappingRow): MenuGroups {
  return row.choices().map(group => ({ label: group.label, items: group.items.map(({ id, label, description, later, disabled }) => ({
    label, checked: row.reads.some(read => read.output === id), disabled: !!disabled, muted: !!later,
    tutorial: mappingTarget(row.key, id),
    description: [description, later && monitoredNext([id])].filter(Boolean).join('\n') || undefined,
    run: () => row.choose(id),
  })) }));
}
