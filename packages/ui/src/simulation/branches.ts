import { Data } from 'latkit';
import type { SimulationEvent } from '@gridkit/library/gridkit';

export const branchStateTable = 'BranchState';
export const branchStateDataset = 'switching';

/**
 * Each switchable branch's service through a run, as the study's events switch it: a frame at the start and at each event time,
 * which marks read held at the time they show. `branches` are by native id, each an element ID; `out` names those the run's state
 * starts out of service.
 */
export function switching(branches: ReadonlyMap<string, string>, events: readonly SimulationEvent[], out: ReadonlySet<string>): Data {
  const ids = [...branches.values()], state = new Map(ids.map(id => [id, out.has(id) ? 0 : 1]));
  const times = [0], frames = [ids.map(id => state.get(id)!)];
  // A stable sort keeps the submitted order of simultaneous events; the last frame at a time is the one shown there.
  for (const event of [...events].sort((a, b) => a.time - b.time)) {
    const id = event.type === 'out_of_service' || event.type === 'in_service' ? branches.get(event.device) : undefined;
    if (id === undefined) continue;
    state.set(id, Number(event.type === 'in_service'));
    const frame = ids.map(id => state.get(id)!);
    if (times.at(-1) === event.time) frames[frames.length - 1] = frame;
    else { times.push(event.time); frames.push(frame); }
  }
  return new Data(branchStateDataset).axis('Time', 's').replace(branchStateTable, ids)
    .append(branchStateTable, Float64Array.from(times), { inService: Float32Array.from(frames.flat()) });
}
