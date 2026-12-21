import { untrack } from 'svelte';
import type { Notices } from '../notices.svelte.js';
import type { MonitorOptions } from '../plot/plot.js';
import type { Simulation } from './simulation.svelte.js';

/** Attach inside the case's effect root so that all observers leave with the case. */
export function observeSimulation(simulation: Simulation, options: () => MonitorOptions, notices: Notices) {
  $effect(() => {
    const run = simulation.run, monitor = options();
    untrack(() => run?.configureMonitor(monitor));
  });
  $effect(() => simulation.handOver());
  let running = false;
  $effect(() => {
    const run = simulation.run, busy = !!run?.busy;
    untrack(() => {
      if (busy !== running && (busy || run && !run.error))
        void notices.announce(busy ? 'Simulation started.' : run!.cancelled ? 'Simulation stopped.' : 'Simulation completed.');
      running = busy;
    });
  });
  $effect(() => {
    const run = simulation.run, message = run?.error;
    if (run && !message) { untrack(() => notices.clear('simulation')); return; }
    if (!run || !message) return;
    const log = run.artifacts.find(artifact => artifact.name === 'log');
    untrack(() => {
      notices.notify(message, { key: 'simulation',
        ...run.openingError && { action: { label: 'Retry opening results', run: () => run.retryOpening() } },
        ...log && 'href' in log && { link: { label: 'Download log', href: log.href, file: log.file } } });
    });
  });
}
