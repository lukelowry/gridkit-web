<script lang="ts">
  import { reload, replaced, setNotices } from 'ui';
  import { untrack } from 'svelte';
  import Lazy from 'ui/Lazy.svelte';
  import { Tutorials } from '../tutorials/tutorials.svelte.js';
  import TutorialsDialog from '../tutorials/TutorialsDialog.svelte';
  import type { Workspace } from '../workspace.svelte.js';
  import Welcome from './Welcome.svelte';

  let { workspace }: { workspace: Workspace } = $props();
  const { appearance, configured, dialogs, notices, opening } = untrack(() => workspace);
  setNotices(notices);
  const tutorials = new Tutorials(untrack(() => workspace));
  $effect(() => tutorials.follow());

  // The views, the case's own code, the GPU and what it draws with are made ready while the user chooses a case.
  const views = () => import('./App.svelte');
  const warming = new AbortController();
  const ready = [
    () => workspace.prepare(), views,
    () => import('renderer').then(({ startRenderer }) => startRenderer(configured.then(() => workspace.site))),
    () => import('../warm/warm.js').then(({ warm }) => warm(workspace, warming.signal)),
  ];
  void configured.then(() => { for (const load of ready) load().catch(() => {}); });
  // A case that opens has the GPU to itself.
  $effect(() => { if (opening.busy) warming.abort(); });

  $effect.pre(() => {
    const { theme, motion, contrast } = appearance;
    Object.assign(document.documentElement.dataset, { theme, motion, contrast });
  });
  let outdated = false;
  $effect(() => {
    if (outdated || !notices.list.length || notices.list.some(({ action }) => action?.label === reload.label)) return;
    void replaced().then(yes => {
      if (!yes || outdated) return;
      outdated = true;
      notices.notify('GridKit Web updated.', { key: 'replaced', action: reload });
    });
  });
  function drop(files: readonly File[]) {
    if (workspace.session) workspace.session.offer(files);
    else void workspace.openCase({ files });
  }
</script>

<svelte:window
  ondragover={event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); }}
  ondrop={event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    drop([...event.dataTransfer.files]);
  }} />

{#if workspace.session}
  {@const session = workspace.session}
  <Lazy load={views} dialog={{ label: 'Case', onclose: workspace.closeCase }}>
    {#snippet children({ default: App })}<App {workspace} {session} {tutorials} />{/snippet}
  </Lazy>
{:else}
  <Welcome {workspace} />
{/if}
<!-- Tutorials are chosen with a case open or without one. -->
{#if dialogs.showing('tutorials')}
  <TutorialsDialog {workspace} {tutorials} onclose={() => dialogs.close('tutorials')} />
{/if}
