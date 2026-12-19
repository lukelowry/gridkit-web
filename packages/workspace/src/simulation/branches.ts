import { Data } from 'latkit';
import type { StudyEvent } from 'formats';

export const branchStateTable = 'BranchState';
export const branchStateDataset = 'switching';

/** Write one initial frame. Subsequent frames update only the branches that switched. */
export function switching(branches: ReadonlyMap<string, string>, events: readonly StudyEvent[], out: ReadonlySet<string>): Data {
  const ids = [...branches.values()];
  const frames = new Map<number, Map<string, number>>();
  for (const { switching: change, time } of events) {
    if (!change || time === undefined) continue;
    const id = branches.get(change.device);
    if (id === undefined) continue;
    let frame = frames.get(time);
    if (!frame) frames.set(time, frame = new Map());
    // The last action at the same instant wins.
    frame.set(id, Number(change.online));
  }
  const initial = frames.get(0);
  const inService = Float32Array.from(ids, id => initial?.get(id) ?? Number(!out.has(id)));
  const data = new Data(branchStateDataset).axis('Time', 's').replace(branchStateTable, ids)
    .append(branchStateTable, 0, { inService });
  frames.delete(0);
  for (const [time, changes] of [...frames].sort(([a], [b]) => a - b))
    data.append(branchStateTable, time, { inService: Float32Array.from(changes.values()) }, { ids: [...changes.keys()] });
  return data;
}
