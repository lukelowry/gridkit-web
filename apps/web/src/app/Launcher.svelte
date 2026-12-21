<script lang="ts">
  import { untrack } from 'svelte';
  import type { Workspace } from 'workspace';
  import { setWorkspace } from '../context.js';
  import Lazy from '../ui/Lazy.svelte';
  import { reload, replaced } from '../ui/errors.js';
  import TutorialsDialog from './TutorialsDialog.svelte';
  import Welcome from './Welcome.svelte';

  let props: { workspace: Workspace } = $props();
  const workspace = setWorkspace(untrack(() => props.workspace)), { notices, preferences } = workspace;
  const views = () => import('./App.svelte');
  // The GPU waits for the deployment's settings.
  const gpu = () => import('../ui/latkit.js').then(({ preload, rendererStartup }) => { rendererStartup(workspace.configured); preload(); });
  // The geography chosen is read once, for every case the page opens.
  const geography = () => import('../network/geography.js').then(({ geographyOptions, loadGeography }) => {
    const url = geographyOptions(preferences.site, preferences.value.geography).style?.url;
    if (url) void loadGeography(url);
  });
  // Warm the views, session code, GPU and geography while the user chooses a case.
  void Promise.resolve(workspace.configured).then(() => {
    workspace.prepare();
    views().catch(() => {});
    gpu().catch(() => {});
    geography().catch(() => {});
  });
  $effect(() => {
    if (!workspace.opening) return;
    gpu().catch(() => {});
  });
  $effect.pre(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.dataset.motion = preferences.motion;
    document.documentElement.dataset.contrast = preferences.contrast;
  });
  let outdated = false;
  $effect(() => {
    if (outdated || !notices.list.length) return;
    void replaced().then(yes => {
      if (!yes || outdated) return;
      outdated = true;
      notices.notify('GridKit Web was updated since this page opened.', { key: 'replaced', action: reload });
    });
  });
</script>

<svelte:window
  ondragover={event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); }}
  ondrop={event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    const files = [...event.dataTransfer.files];
    if (workspace.session) workspace.session.importInputs(files);
    else void workspace.openCase({ kind: 'files', files });
  }} />

{#if workspace.session}
  <Lazy load={views} dialog={{ label: 'Case', onclose: workspace.closeCase }}>
    {#snippet children({ default: CaseApp })}<CaseApp />{/snippet}
  </Lazy>
{:else}
  <Welcome />
{/if}
<!-- Tutorials are chosen with a case open or without one. -->
{#if workspace.dialogs.showing('tutorials')}
  <TutorialsDialog onclose={() => workspace.dialogs.close('tutorials')} />
{/if}
