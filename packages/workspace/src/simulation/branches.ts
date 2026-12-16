import { Data } from 'latkit';
import type { SolverApplication, SimulationEvent } from 'solver';

export const branchStateTable = 'BranchState';
export const branchStateDataset = 'switching';

/**
 * Each switchable branch's service through a run, as the study's events switch it: a frame at the start and at each event time,
 * which marks read held at the time they show. `branches` are by native id, each an element ID; `out` names those the run's state
 * starts out of service.
 */
export function switching(application: SolverApplication, branches: ReadonlyMap<string, string>, events: readonly SimulationEvent[], out: ReadonlySet<string>): Data {
  const ids = [...branches.values()], index = new Map<string, number>();
  ids.forEach((id, i) => index.set(id, i));
  const changes = events.flatMap(event => {
    const change = application.switching(event);
    if (!change) return [];
    const id = branches.get(change.device);
    return id === undefined ? [] : [{ time: event.time, row: index.get(id)!, value: Number(change.online) }];
  }).sort((a, b) => a.time - b.time);
  const times = Float64Array.from(new Set([0, ...changes.map(change => change.time)]));
  const frames = new Float32Array(times.length * ids.length).fill(1);
  for (const id of out) {
    const row = index.get(id);
    if (row !== undefined) frames[row] = 0;
  }
  // Copy each frame once, then apply simultaneous changes in submission order.
  let frame = 0;
  for (const { time, row, value } of changes) {
    if (time !== times[frame]) {
      frames.copyWithin((frame + 1) * ids.length, frame * ids.length, (frame + 1) * ids.length);
      frame++;
    }
    frames[frame * ids.length + row] = value;
  }
  return new Data(branchStateDataset).axis('Time', 's').replace(branchStateTable, ids)
    .append(branchStateTable, times, { inService: frames });
}
