<script lang="ts">
  import Lazy from '../ui/Lazy.svelte';
  import { getSession, getWorkspace } from '../context.js';
  import { focusable } from '../page.js';
  import type SolverSettings from './SolverSettings.svelte';
  const workspace = getWorkspace(), session = getSession(), { solver } = workspace, { simulation } = session;
  let form = $state<SolverSettings>(), region: HTMLElement;
  /** Why a run cannot start, while none runs. */
  const unavailable = $derived(session.stateError || (session.state && !session.inspected ? 'Reading the starting state…' : '')
    || session.partitionError || (session.partition && !session.membership ? 'Reading the partition…' : '')
    || solver.error || (solver.status === 'connecting' ? 'Connecting to solver…' : ''));
  workspace.notices.watch(() => solver.error, () => ({ action: { label: 'Retry connection', run: () => {
    if (solver.status === 'unreachable' && !solver.pending) void solver.connect();
  } } }));
  function focus() { region?.focus({ preventScroll: true }); }
  focusable('solver', focus);
  export function controls() {
    const canRun = session.canRun, busy = simulation.busy;
    return { valid: form ? !session.studyJsonError : null, canRun: canRun && !!form, busy,
      availability: !canRun && !busy ? unavailable || 'Simulation unavailable.' : '',
      review: () => form?.focusIssue(), run: () => { session.runStudy(); }, stop: () => simulation.cancel(),
      importSettings: () => form?.importSettings(),
      reset: () => { session.resetStudy(); focus(); } };
  }
</script>
<section class="solver-view" aria-label="Solver" tabindex="-1" bind:this={region}>
  <div class="solver-body property-list c-scroll-region"><div class="solver-form">
    <Lazy load={() => import('./SolverSettings.svelte')}>
      {#snippet children({ default: SolverSettings })}<SolverSettings bind:this={form} />{/snippet}
    </Lazy>
  </div></div>
</section>
<style>
  .solver-view { display: flex; flex-direction: column; height: 100%; min-width: 0; min-height: 0; }
  .solver-body { display: flex; flex-direction: column; flex: 1; padding-top: var(--spacing-sm); }
  .solver-form { display: flex; flex-direction: column; flex: 1; }
</style>
