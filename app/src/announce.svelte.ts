import type { Download, Simulation } from 'run';
import type { StudyInputs } from 'study';
import { untrack } from 'svelte';
import { reload, type Notices } from 'ui';

/** Says when a run starts and ends, and shows why one failed. Called in an effect scope. */
export function announceRuns(simulation: Simulation, notices: Notices, save: (file: Download) => void) {
  let running = false;
  $effect(() => {
    const { run } = simulation, busy = !!run?.busy;
    if (busy !== running && (busy || run && !run.error))
      void notices.announce(busy ? 'Simulation started.' : run!.stopped ? 'Simulation stopped.' : 'Simulation completed.');
    running = busy;
  });
  $effect(() => {
    const { run } = simulation;
    if (!run?.error) return;
    const { error, recording } = run, unopened = !!recording.error, log = run.downloads.find(({ name }) => name === 'log');
    untrack(() => notices.notify(error, { key: 'simulation',
      ...unopened ? { action: { label: 'Retry opening results', run: () => recording.retry() } }
        // The site has another GridKit, which only a new page asks for.
        : run.status.error?.code === 'missing' && { action: reload },
      ...log && { secondary: { label: 'Download log', run: () => save(log) } } }));
    return () => untrack(() => notices.clear('simulation'));
  });
}

/** Says when a partition is read, and shows why an input could not be. Called in an effect scope. */
export function announceInputs({ state, partition }: StudyInputs, notices: Notices) {
  notices.watch(() => state.error);
  notices.watch(() => partition.error);
  $effect(() => {
    const { value } = partition;
    if (value) void notices.announce(`Partition loaded. ${value.leaves.length} partitions, ${value.external.size} external buses.`);
  });
}
