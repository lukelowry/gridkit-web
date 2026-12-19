<script lang="ts">
  import type { ArtifactName } from 'solver';
  import type SolverView from './SolverView.svelte';
  import { fileName, type Command } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import IconButton from '../ui/IconButton.svelte';
  import Menu from '../ui/Menu.svelte';
  let { solver }: { solver: SolverView } = $props();
  const workspace = getWorkspace(), session = getSession();
  const run = $derived(session.simulation.run);
  const state = $derived(solver.controls());
  const description = $props.id();
  const labels: Record<ArtifactName, string> = { results: 'Results', log: 'Log' };
  // What the run made, and what it was given, which the solver settings may since have left: a solver file to keep beside its case.
  const downloads = $derived.by((): Command[] => {
    if (!run) return [];
    const latest = session.simulation.latest!;
    const shown = run.recordings.current;
    const extra = latest.recordings.attempts.filter(e => !shown.includes(e));
    const downloads = [...shown, ...extra].flatMap(e => e.artifacts.map((artifact): Command => {
      const label = labels[artifact.name], name = run.multiple || latest.multiple ? e.solver.name + ' ' : '';
      const kind = artifact.name === 'results' && e.status.state !== 'completed' ? 'partial ' : '';
      const prefix = name + (extra.includes(e) ? 'latest ' : '') + kind;
      const item = prefix ? { ...artifact, file: fileName(prefix.trim() + '-' + artifact.file) } : artifact;
      return { label: 'Download ' + prefix + label.toLowerCase(), icon: 'download', run: () => workspace.download(item, label) };
    }));
    downloads.push({ label: "Download run's solver file", icon: 'download', run: () => { void workspace.download(run.solverDownload, 'Solver file'); } });
    if (latest !== run && extra.some(e => e.recorded)) downloads.push({
      label: "Download latest run's solver file", icon: 'download', run: () => { void workspace.download(latest.solverDownload, 'Solver file'); },
    });
    return downloads;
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
    [{ label: 'Download solver file', icon: 'download', disabled: !state.valid, run: () => { void workspace.download(session.solverDownload, 'Solver file'); } }],
    downloads,
  ]}>
    {#snippet trigger(popup, expanded)}<IconButton label="Downloads" icon="download" aria-haspopup="menu" aria-expanded={expanded} popovertarget={popup} />{/snippet}
  </Menu>
  <IconButton label="Reset solver settings" icon="undo" onclick={state.reset} />
</div>

<style>
  .solver-actions { justify-content: flex-end; }
</style>
