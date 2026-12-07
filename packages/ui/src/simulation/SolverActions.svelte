<script lang="ts">
  import type { ArtifactName } from '@gridkit/solver';
  import type SolverView from './SolverView.svelte';
  import type { RunSession } from './run.svelte.js';
  import type { CaseSession } from '../app/session.svelte.js';
  import { download, solverDownload } from '../app/downloads.js';
  import type { Command } from '../ui/menu.js';
  import Icon from '../ui/Icon.svelte';
  import Menu from '../ui/Menu.svelte';
  let { solver, session, run }: { solver: SolverView; session: CaseSession; run: RunSession | null } = $props();
  const state = $derived(solver.controls());
  const description = $props.id();
  const labels: Record<ArtifactName, string> = { results: 'Results', log: 'Log' };
  // What the run made, and what it was given, which the solver settings may since have left: a solver file to keep beside its case.
  const downloads = $derived.by((): Command[] => {
    if (!run) return [];
    const settings = run.solverDownload;
    return [
      ...run.artifacts.map((artifact): Command => ({ label: `Download ${labels[artifact.name].toLowerCase()}`, icon: 'download',
        run: () => { void download(artifact, labels[artifact.name]); } })),
      { label: "Download run's solver settings", icon: 'download', run: () => { void download(settings, 'Solver settings'); } },
    ];
  });
</script>
<div class="solver-actions">
  <button type="button" class="primary run" class:running={state.busy} aria-label={state.busy ? 'Stop simulation' : 'Run simulation'}
    disabled={!state.busy && (!state.canRun || state.invalid)} aria-describedby={state.invalid || state.availability ? description : undefined}
    onclick={() => { if (state.busy) state.stop(); else state.run(); }}>
    <Icon name={state.busy ? 'stop' : 'play'} /><span class="run-label"><span class:inactive={state.busy}>Run</span><span class:inactive={!state.busy}>Stop</span></span>
  </button>
  <span class="sr-only" id={description} role="status">{state.invalid ? 'Check settings in Solver options.' : state.availability}</span>
  <Menu label="Solver options" align="end" groups={[
    [{ label: 'Check settings', icon: 'warning', disabled: !state.invalid, run: state.review }],
    [{ label: 'Import solver settings', icon: 'open', run: state.importSettings },
      { label: 'Download solver settings', icon: 'download', disabled: state.invalid, run: () => { void download(solverDownload(session), 'Solver settings'); } }],
    downloads,
    [{ label: 'Reset solver settings', icon: 'undo', run: state.reset }],
  ]}>
    {#snippet trigger(popup, expanded)}<button type="button" class="c-icon-btn" aria-label="Solver options" title="Solver options" aria-haspopup="menu" aria-expanded={expanded} popovertarget={popup}><Icon name="more" /></button>{/snippet}
  </Menu>
</div>
<style>
  .solver-actions, .run { display: flex; align-items: center; gap: var(--spacing-xs); }
  .solver-actions { justify-content: flex-end; flex-wrap: nowrap; }
  .run-label { display: grid; }
  .run-label > span { grid-area: 1 / 1; }
  .inactive { visibility: hidden; }
  .running { background: var(--color-error-surface); border-color: var(--color-error); color: var(--color-error); }
  /* Above the primary hover, which would put the error text on the primary color. */
  .running:hover:not(:disabled) { background: color-mix(in oklch, var(--color-error-surface) 90%, var(--color-error)); }
  @media (max-width: 767px) { .run { padding-inline: var(--spacing-sm); } }
</style>
