<script lang="ts">
  import { tick } from 'svelte';
  import type { Library } from '@gridkit/library';
  import type { Solver } from '@gridkit/solver';
  import type { Connection } from '../services/connection.svelte.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import type { Workspace } from './workspace.svelte.js';
  import type App from './App.svelte';
  import LibraryDialog from '../library/LibraryDialog.svelte';
  import AppShell from '../ui/AppShell.svelte';
  import Toasts from '../ui/Toasts.svelte';
  import { errorMessage, reload, replaced } from '../ui/errors.js';
  import type { Command } from '../ui/menu.js';
  import { announce, clearNotice, notify, toasts, watchNotice } from '../ui/toasts.svelte.js';
  import { Dialogs } from './dialogs.svelte.js';
  import Welcome from './Welcome.svelte';

  let { client, library, preferences, settings }: {
    client: Connection<Solver>; library: Connection<Library>; preferences: PreferencesState; settings: Promise<void> | undefined;
  } = $props();
  const stack = new Dialogs();
  let picker: HTMLInputElement;
  let welcome = $state<Welcome>();
  let CaseApp = $state.raw<typeof App>();
  let app = $state<App>();
  let opening = $state(false);
  const busy = $derived(opening || !!app?.workspace.busy);
  const actions = $derived.by(() => {
    const items: Command[] = [];
    if (library.status !== 'absent') {
      const connecting = library.status === 'connecting';
      items.push({ label: 'Open from library…', icon: 'library', popup: 'dialog', busy: connecting,
        disabled: busy || connecting, run: () => stack.open({ kind: 'library' }) });
    }
    items.push({ label: 'Open files…', icon: 'open', disabled: busy, run: () => picker.click() });
    return items;
  });

  // Keep the picker and library usable before loading the views that work with a case. Each try says only why it failed.
  async function open<T>(prepare: () => Promise<T>, read: (workspace: Workspace, value: T) => Promise<boolean>) {
    if (busy) return false;
    opening = true;
    clearNotice('open');
    void announce('Opening case…');
    try {
      const [component, value] = await Promise.all([CaseApp ?? import('./App.svelte').then(module => module.default), prepare()]);
      if (!CaseApp) { CaseApp = component; await tick(); }
      return app ? await read(app.workspace, value) : false;
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === 'AbortError')) notify(errorMessage(cause, 'Could not open the case.'), { key: 'open' });
      return false;
    } finally { opening = false; }
  }
  function files(selected: readonly File[]) {
    if (selected.length) void open(() => Promise.resolve(selected), (workspace, files) => workspace.openFiles(files));
  }
  $effect.pre(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.dataset.motion = preferences.motion;
    document.documentElement.dataset.contrast = preferences.contrast;
  });
  watchNotice(() => preferences.issue);
  let outdated = false;
  $effect(() => {
    if (outdated || !toasts.length) return;
    void replaced().then(yes => {
      if (!yes || outdated) return;
      outdated = true;
      notify('GridKit Web was updated since this page opened.', { key: 'replaced', action: reload });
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
{#if !app?.workspace.caseSession.opened}
  <AppShell {busy}>
    <div class="view-area"><Welcome bind:this={welcome} {actions} /><Toasts /></div>
  </AppShell>
{/if}
{#if CaseApp}
  <CaseApp bind:this={app} {preferences} {client} {settings} {stack} openActions={actions} focusWelcome={() => welcome?.focus()} />
{/if}
{#if stack.showing('library')}
  <LibraryDialog {library} label="Library" onclose={() => { if (!app?.workspace.caseSession.busy) stack.close('library'); }}
    oncase={(source, entry, state, reading) => open(() => source.read(entry.path, reading), (workspace, file) => reading.signal?.aborted
      ? Promise.resolve(false) : workspace.openCase(source, entry, state, reading, file))} />
{/if}
