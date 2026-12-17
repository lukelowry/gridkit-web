<script lang="ts">
  import { untrack } from 'svelte';
  import { errorMessage, type Command, type Workspace } from 'workspace';
  import type App from './App.svelte';
  import { setWorkspace } from '../context.js';
  import LibraryDialog from '../library/LibraryDialog.svelte';
  import AppShell from '../ui/AppShell.svelte';
  import Toasts from '../ui/Toasts.svelte';
  import { reload, replaced } from '../ui/errors.js';
  import Welcome from './Welcome.svelte';
  import AddSolver from './AddSolver.svelte';
  import { solverLink } from '../solver-link.js';

  let props: { workspace: Workspace } = $props();
  const workspace = setWorkspace(untrack(() => props.workspace)), { dialogs, library, notices, preferences } = workspace;
  let suggestion = $state('');
  function openSolverLink() {
    const linked = solverLink(new URL(location.href));
    if (!linked) return;
    history.replaceState(history.state, '', location.pathname + location.search);
    suggestion = linked.href;
    dialogs.open({ kind: 'solver' });
  }
  openSolverLink();
  let picker: HTMLInputElement;
  let CaseApp = $state.raw<typeof App>();
  const openFiles: Command = $derived({
    label: 'Open files…', icon: 'open', disabled: workspace.busy, run: () => picker.click(),
  });
  const connecting = $derived(library.status === 'connecting');
  const fromLibrary: Command | undefined = $derived(library.status === 'absent' ? undefined : {
    label: 'Open from library…', icon: 'library', popup: 'dialog', busy: connecting,
    disabled: workspace.busy || connecting, run: () => dialogs.open({ kind: 'library' }),
  });
  let loading: Promise<void> | undefined;
  const views = () => loading ??= import('./App.svelte').then(module => { CaseApp = module.default; }, (cause: unknown) => {
    loading = undefined;
    throw cause;
  });
  // The GPU waits for the deployment's settings.
  const gpu = () => import('../ui/latkit.js').then(({ preload, rendererStartup }) => { rendererStartup(workspace.configured); preload(); });
  // What a case opens into loads once the deployment's settings are read, before any case is chosen: its views, its session and
  // the GPU. A case chosen sooner, or after a load failed, loads them as it opens.
  void Promise.resolve(workspace.configured).then(() => {
    workspace.prepare();
    views().catch(() => {});
    gpu().catch(() => {});
  });
  $effect(() => {
    if (!workspace.opening) return;
    gpu().catch(() => {});
    views().catch((cause: unknown) => notices.notify(errorMessage(cause, 'Could not open the case.'), { key: 'open' }));
  });
  function files(selected: readonly File[]) { void workspace.openFiles(selected); }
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

<svelte:window onhashchange={openSolverLink}
  ondragover={event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); }}
  ondrop={event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    files([...event.dataTransfer.files]);
  }} />
<input hidden type="file" multiple accept=".json,.csv,.xlsx" aria-label="Open case files" bind:this={picker}
  onchange={event => {
    const selected = [...event.currentTarget.files ?? []];
    event.currentTarget.value = '';
    files(selected);
  }} />
<!-- The welcome page stays until the case's views can show it. -->
{#if !(CaseApp && workspace.session?.case)}
  <AppShell busy={workspace.busy}>
    <div class="view-area"><Welcome action={fromLibrary ?? openFiles} /><Toasts /></div>
  </AppShell>
{/if}
{#if CaseApp && workspace.session}
  <CaseApp openActions={fromLibrary ? [fromLibrary, openFiles] : [openFiles]} />
{/if}
{#if dialogs.showing('solver')}
  {#key suggestion}
    <AddSolver {suggestion} onclose={() => { suggestion = ''; dialogs.close('solver'); }} />
  {/key}
{/if}
{#if dialogs.showing('library')}
  <LibraryDialog {openFiles} />
{/if}
