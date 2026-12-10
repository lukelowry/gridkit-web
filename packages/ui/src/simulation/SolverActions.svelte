<script lang="ts">
  import type { ArtifactName } from '@gridkit/solver';
  import type SolverView from './SolverView.svelte';
  import type { RunSession } from './run.svelte.js';
  import type { CaseSession } from '../app/session.svelte.js';
  import { download, solverDownload } from '../app/downloads.js';
  import type { Command } from '../ui/menu.js';
  import IconButton from '../ui/IconButton.svelte';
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
      { label: "Download run's solver file", icon: 'download', run: () => { void download(settings, 'Solver file'); } },
    ];
  });
</script>
<div class="c-toolbar__group solver-actions">
  <IconButton label={state.busy ? 'Stop simulation' : 'Run simulation'} icon={state.busy ? 'stop' : 'play'}
    disabled={!state.busy && (!state.canRun || !state.valid)} aria-describedby={state.valid === false || state.availability ? description : undefined}
    onclick={() => { if (state.busy) state.stop(); else state.run(); }} />
  <span class="sr-only" id={description} role="status">{state.valid === false ? 'Check solver settings.' : state.availability}</span>
  {#if state.valid === false}<IconButton label="Check settings" icon="warning" onclick={state.review} />{/if}
  <IconButton label="Import solver file" icon="open" onclick={state.importSettings} />
  <Menu label="Downloads" align="end" groups={[
    [{ label: 'Download solver file', icon: 'download', disabled: !state.valid, run: () => { void download(solverDownload(session), 'Solver file'); } }],
    downloads,
  ]}>
    {#snippet trigger(popup, expanded)}<IconButton label="Downloads" icon="download" aria-haspopup="menu" aria-expanded={expanded} popovertarget={popup} />{/snippet}
  </Menu>
  <IconButton label="Reset solver settings" icon="undo" onclick={state.reset} />
</div>

<style>
  .solver-actions { justify-content: flex-end; }
</style>
