<script lang="ts">
  import { untrack } from 'svelte';
  import { errorMessage, type Command, type Workspace } from '@gridkit/workspace';
  import type App from './App.svelte';
  import { setWorkspace } from '../context.js';
  import LibraryDialog from '../library/LibraryDialog.svelte';
  import AppShell from '../ui/AppShell.svelte';
  import Toasts from '../ui/Toasts.svelte';
  import { reload, replaced } from '../ui/errors.js';
  import Welcome from './Welcome.svelte';

  let props: { workspace: Workspace } = $props();
  const workspace = setWorkspace(untrack(() => props.workspace)), { dialogs, library, notices, preferences } = workspace;
  let picker: HTMLInputElement;
  let CaseApp = $state.raw<typeof App>();
  const actions = $derived.by(() => {
    const items: Command[] = [], busy = workspace.busy;
    if (library.status !== 'absent') {
      const connecting = library.status === 'connecting';
      items.push({ label: 'Open from library…', icon: 'library', popup: 'dialog', busy: connecting,
        disabled: busy || connecting, run: () => dialogs.open({ kind: 'library' }) });
    }
    items.push({ label: 'Open files…', icon: 'open', disabled: busy, run: () => picker.click() });
    return items;
  });
  // The views that show a case, and the GPU, load while a case is read; the GPU waits for the deployment's settings.
  let loading: Promise<void> | undefined;
  $effect(() => {
    if (!workspace.opening) return;
    void import('../ui/latkit.js').then(({ preload, rendererStartup }) => { rendererStartup(workspace.configured); preload(); });
    loading ??= import('./App.svelte').then(module => { CaseApp = module.default; }, (cause: unknown) => {
      loading = undefined;
      notices.notify(errorMessage(cause, 'Could not open the case.'), { key: 'open' });
    });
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

<svelte:window ondragover={event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); }}
  ondrop={event => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    files([...event.dataTransfer.files]);
  }} />
<input hidden type="file" multiple accept=".json" aria-label="Open case files" bind:this={picker}
  onchange={event => {
    const selected = [...event.currentTarget.files ?? []];
    event.currentTarget.value = '';
    files(selected);
  }} />
<!-- The welcome page stays until the case's views can show it. -->
{#if !(CaseApp && workspace.session?.case)}
  <AppShell busy={workspace.busy}>
    <div class="view-area"><Welcome {actions} /><Toasts /></div>
  </AppShell>
{/if}
{#if CaseApp && workspace.session}
  <CaseApp openActions={actions} />
{/if}
{#if dialogs.showing('library')}
  <LibraryDialog />
{/if}
