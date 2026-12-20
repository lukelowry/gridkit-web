import { Data } from 'latkit';
import type { CaseDocument, StudyEvent } from 'formats';

export const branchStateTable = 'BranchState';
export const branchStateDataset = 'switching';

/** The network treats all other branches as in service. Most fault studies need no switching table. */
export function switching(document: CaseDocument, events: readonly StudyEvent[], offline: readonly string[]) {
  const out = new Set(offline.flatMap(device => document.find('devices', device)?.id ?? []));
  const affected = new Set(out);
  const frames = new Map<number, Map<string, number>>();
  for (const { switching: change, time } of events) {
    if (!change || time === undefined) continue;
    const id = document.find('devices', change.device)?.id;
    if (id === undefined) continue;
    affected.add(id);
    let frame = frames.get(time);
    if (!frame) frames.set(time, frame = new Map());
    // The last action at the same instant wins.
    frame.set(id, Number(change.online));
  }
  if (!affected.size) return;
  const ids = [...affected], initial = frames.get(0);
  const inService = Float32Array.from(ids, id => initial?.get(id) ?? Number(!out.has(id)));
  const data = new Data(branchStateDataset).axis('Time', 's').replace(branchStateTable, ids)
    .append(branchStateTable, 0, { inService });
  frames.delete(0);
  for (const [time, changes] of [...frames].sort(([a], [b]) => a - b))
    data.append(branchStateTable, time, { inService: Float32Array.from(changes.values()) }, { ids: [...changes.keys()] });
  return data;
}
