import type { Data } from 'latkit';
import type { SimulationEvent } from '@gridkit/library/gridkit';

export const branchStateTable = 'BranchState';
export const branchStateDataset = 'switching';

/** Switching state from the submitted study, keyed by the case snapshot's element IDs. */
export class BranchState {
  #events: { time: number; id: string; before: number; after: number }[] = [];
  #values: Map<string, number>;
  #cursor = 0;

  /** `branches` by native id, each an element ID; `out`, the element IDs of those the run's state starts out of service. */
  constructor(private readonly data: Data, branches: ReadonlyMap<string, string>, events: readonly SimulationEvent[] = [], out: ReadonlySet<string> = new Set()) {
    const ids = [...branches.values()], start = (id: string) => out.has(id) ? 0 : 1;
    this.#values = new Map(ids.map(id => [id, start(id)]));
    const values = new Map(this.#values);
    // Stable ordering also preserves the submitted order of simultaneous events.
    for (const event of [...events].sort((a, b) => a.time - b.time)) {
      if (!('device' in event)) continue;
      const id = branches.get(event.device);
      if (id === undefined) continue;
      const before = values.get(id)!, after = Number(event.type === 'in_service');
      this.#events.push({ time: event.time, id, before, after });
      values.set(id, after);
    }
    data.replace(branchStateTable, ids, { inService: ids.map(start) });
    this.seek(0);
  }

  /** Only crossed events are visited; only changed rows are uploaded, even on a long seek. */
  seek(time: number) {
    if ((this.#events[this.#cursor - 1]?.time ?? -Infinity) <= time && (this.#events[this.#cursor]?.time ?? Infinity) > time) return;
    const changes = new Map<string, number>();
    while (this.#cursor < this.#events.length && this.#events[this.#cursor]!.time <= time) {
      const event = this.#events[this.#cursor++]!;
      changes.set(event.id, event.after);
    }
    while (this.#cursor > 0 && this.#events[this.#cursor - 1]!.time > time) {
      const event = this.#events[--this.#cursor]!;
      changes.set(event.id, event.before);
    }
    const ids: string[] = [], inService: number[] = [];
    for (const [id, value] of changes) if (this.#values.get(id) !== value) {
      ids.push(id); inService.push(value); this.#values.set(id, value);
    }
    if (ids.length) this.data.set(branchStateTable, ids, { inService });
  }
}
