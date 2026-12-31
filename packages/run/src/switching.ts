import type { CaseDocument, StudyEvent } from 'formats';
import { Data } from 'latkit';

/** The dataset and table that say when branches are in service. Every branch it leaves out always is. */
export const switchingName = 'switching', switchingTable = 'BranchState';

/** When `events` and a state's `offline` devices take branches in and out of service; undefined where none do. */
export function switching(document: CaseDocument, events: readonly StudyEvent[], offline: readonly string[]) {
  const find = (device: string) => document.find('devices', device)?.id;
  const out = new Set(offline.flatMap(device => find(device) ?? [])), affected = new Set(out);
  const frames = new Map<number, Map<string, number>>();
  for (const { online, time, target } of events) {
    const id = online === undefined || time === undefined ? undefined : find(String(target));
    if (id === undefined) continue;
    affected.add(id);
    let frame = frames.get(time!);
    if (!frame) frames.set(time!, frame = new Map());
    // The last action at the same instant wins.
    frame.set(id, Number(online));
  }
  if (!affected.size) return;
  const ids = [...affected], initial = frames.get(0);
  const inService = Float32Array.from(ids, id => initial?.get(id) ?? Number(!out.has(id)));
  const data = new Data(switchingName).axis('Time', 's').replace(switchingTable, ids).append(switchingTable, 0, { inService });
  frames.delete(0);
  for (const [time, changes] of [...frames].sort(([a], [b]) => a - b))
    data.append(switchingTable, time, { inService: Float32Array.from(changes.values()) }, { ids: [...changes.keys()] });
  return data;
}
