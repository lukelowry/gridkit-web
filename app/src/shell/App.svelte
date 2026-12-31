<script module lang="ts">
  // The network view loads with the views around it, before a case opens into them.
  const networkView = () => import('network/NetworkView.svelte');
  networkView().catch(() => {});
</script>

<script lang="ts">
  import type { ElementRef } from 'formats';
  import type { CaseInput } from 'library';
  import { undocked } from 'network';
  import type NetworkView from 'network/NetworkView.svelte';
  import { untrack } from 'svelte';
  import { errorMessage, mark, type Command, type MenuGroups } from 'ui';
  import AppShell from 'ui/AppShell.svelte';
  import Dialog from 'ui/Dialog.svelte';
  import Icon from 'ui/Icon.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import Lazy from 'ui/Lazy.svelte';
  import Menu from 'ui/Menu.svelte';
  import Notice from 'ui/Notice.svelte';
  import Toasts from 'ui/Toasts.svelte';
  import leaf from '../assets/leaf.svg';
  import CaseDetails from '../case/CaseDetails.svelte';
  import CaseIssues from '../case/CaseIssues.svelte';
  import ElementDialog from '../case/ElementDialog.svelte';
  import type { ExportRequest } from '../export/export.js';
  import { focusable } from '../focus.js';
  import { caseMenu, elementMenu } from '../menus.js';
  import type { CaseSession } from '../session.svelte.js';
  import Tutorial from '../tutorials/Tutorial.svelte';
  import type { Tutorials } from '../tutorials/tutorials.svelte.js';
  import type { Workspace } from '../workspace.svelte.js';
  import Dock from './Dock.svelte';
  import RunButton from './RunButton.svelte';
  import { shortcutKey } from './shortcuts.js';

  let { workspace, session, tutorials }: { workspace: Workspace; session: CaseSession; tutorials: Tutorials } = $props();
  const { dialogs, preferences } = untrack(() => workspace);
  const { inputs, monitor, network, opened, simulation, views } = untrack(() => session);
  const inputKinds: readonly CaseInput[] = ['state', 'partition'];
  const pickers: Partial<Record<CaseInput, HTMLInputElement>> = {};
  let drawing = $state<NetworkView>(), dock = $state<Dock>(), stage = $state<HTMLElement>();
  let areaWidth = $state(0), areaHeight = $state(0);
  const exporting = $derived(dialogs.showing('export'));
  const covered = $derived(dock?.layout() ?? undocked), picture = $derived(drawing?.picture());
  /** What a picture is made of: the network, and the plot beside it as it is when the network has drawn. */
  const request = $derived.by((): ExportRequest | undefined => {
    const shown = picture?.request;
    return shown && untrack(() => {
      const plot = covered.right || covered.bottom ? monitor.picture() : null;
      return { ...shown, ...plot && { plot: { ...plot, dock: covered } } };
    });
  });
  // The network's view loads after the page around it, and takes focus from when it is there.
  $effect(() => { const view = drawing; if (view) return focusable('network', () => view.focus()); });

  /** The menu open at a point: of an element, or of a view where there is none. */
  let menu = $state.raw<{ readonly label: string; readonly at: { readonly x: number; readonly y: number }; readonly groups: MenuGroups } | null>(null);
  const menuIn = (from: 'network' | 'monitor' | 'table') => (ref: ElementRef | null, at: { readonly x: number; readonly y: number }, own: readonly Command[] = []) => {
    if (from === 'table') views.select(ref); else session.pick(ref);
    if (ref) menu = { at, ...elementMenu(workspace, session, ref, from === 'table' ? views.table : null) };
    else if (own.length) menu = { at, label: from === 'network' ? 'Network' : 'Monitor', groups: [own] };
  };
  $effect(() => { if (dialogs.shown.length) menu = null; });

  /** Where the partition puts a bus. */
  const partitionOf = (ref: ElementRef) => ref.collection === 'buses' ? network.membership(ref.id) : '';
</script>

<svelte:window onkeydown={event => shortcutKey(workspace, session, event)} />

{#each inputKinds as kind (kind)}
  <input hidden type="file" multiple accept={`.${kind}.json,.${kind}.msgpack`} aria-label={`Open ${kind} files`} bind:this={pickers[kind]}
    onchange={event => {
      const files = [...event.currentTarget.files ?? []];
      event.currentTarget.value = '';
      session.offer(files, kind);
    }} />
{/each}

{#snippet header()}
  <div class="identity">
    <Menu label="Case menu" sidebar groups={caseMenu(workspace, session, !!picture?.exportable, kind => pickers[kind]?.click())}>
      {#snippet trigger(popup, expanded)}
        {@const issues = [...inputs.state.issues, ...inputs.partition.issues]}
        <button type="button" class="case-button" aria-label={`Case menu, ${opened.name}`} title={[opened.name, ...issues].join('\n')}
          aria-describedby={`${popup}-issues`} aria-haspopup="menu" aria-expanded={expanded} popovertarget={popup}
          {@attach mark('settings')}>
          <img src={leaf} alt="" width="20" height="20" />
          {#if issues.length}<span class={['state-warning', { error: !!inputs.state.error || !!inputs.partition.error }]}><Icon name="warning" /></span>{/if}
          <span class="case-name">{opened.name}</span><Icon name="chevron" />
        </button>
        <span class="sr-only" id={`${popup}-issues`} role="status">{issues.join(' ')}</span>
      {/snippet}
    </Menu>
  </div>
  <div class="header-actions">
    <RunButton busy={simulation.busy} blocker={session.blocker()} onrun={() => session.run()} onstop={() => { void simulation.run?.stop(); }} />
    {#if dock}<IconButton label="Dock" icon="sliders" aria-pressed={dock.showing()} onclick={dock.toggle} {@attach mark('dock')} />{/if}
  </div>
{/snippet}
{#snippet docked()}
  <Dock bind:this={dock} {workspace} {session} {areaWidth} {areaHeight} {menuIn} />
{/snippet}
<AppShell {header} dock={docked}>
  <div class="view-area" bind:this={stage} bind:clientWidth={areaWidth} bind:clientHeight={areaHeight} style:--dock-height="{covered.bottom}px" style:--dock-width="{covered.right}px">
    <div class="notices"><Toasts /></div>
    <div class="view-pane">
      <!-- Rendering that fails stays here: the dock, dialogs, and files keep working. -->
      <svelte:boundary>
        <Lazy load={networkView}>
          {#snippet children({ default: NetworkView })}
            <NetworkView bind:this={drawing} {network} {simulation} still={exporting} dock={covered}
              selected={views.selected} hovered={views.hovered} onhover={ref => views.hover('network', ref)} onselect={session.pick} onopen={session.open}
              onmenu={menuIn('network')} onexport={() => dialogs.open({ kind: 'export' })} onread={() => { void inputs.state.read(); }} />
          {/snippet}
        </Lazy>
        {#snippet failed(error, reset)}
          <Notice message={'Rendering is unavailable. ' + errorMessage(error)} action={{ label: 'Retry', run: reset }} />
        {/snippet}
      </svelte:boundary>
    </div>
  </div>
</AppShell>
<Tutorial {tutorials} waiting={dialogs.shown.length > 0} {stage} />
{#each dialogs.shown as dialog (dialog)}
  {@const onclose = () => dialogs.close(dialog.kind)}
  {#if dialog.kind === 'preferences'}
    <Lazy load={() => import('../settings/PreferencesDialog.svelte')} dialog={{ label: 'Settings', onclose }}>
      {#snippet children({ default: PreferencesDialog })}
        <PreferencesDialog {preferences} site={workspace.site} versions={workspace.solver.value?.versions ?? {}} geographic={opened.document.geographic} {onclose} />
      {/snippet}
    </Lazy>
  {:else if dialog.kind === 'case'}
    <CaseDetails document={opened.document} partition={inputs.partition.value} ondownload={session.download} {onclose} />
  {:else if dialog.kind === 'element'}
    <ElementDialog {opened} state={inputs.state.value} element={dialog.ref} partition={partitionOf(dialog.ref)} {onclose} />
  {:else if dialog.kind === 'export'}
    <Lazy load={() => import('../export/ExportDialog.svelte')} dialog={{ label: 'Export', onclose }}>
      {#snippet children({ default: ExportDialog })}
        {#if request}
          <ExportDialog {request} name={opened.name + ' network'} {preferences} {onclose} />
        {:else}
          <Dialog label="Export" closeLabel="Close export" compact {onclose}>
            <p role="status">{picture?.fault ? 'Network unavailable.' : 'Preparing network…'}</p>
          </Dialog>
        {/if}
      {/snippet}
    </Lazy>
  {:else if dialog.kind === 'issues'}
    <CaseIssues document={opened.document} issues={dialog.issues} ondownload={session.saveCase} {onclose}
      onopen={ref => { if (ref) session.open(ref); else dialogs.open({ kind: 'case' }); }} />
  {/if}
{/each}

{#if menu}
  {@const shown = menu}
  {#key shown}<Menu label={shown.label} at={shown.at} groups={shown.groups} onclose={() => { if (menu === shown) menu = null; }} />{/key}
{/if}

<style>
  /* Measure the full workspace for dock limits. Its first grid cell is the space beside or above the dock. */
  .view-area { container: workspace / size; display: grid;
    grid-template-columns: minmax(0, 1fr) var(--dock-width); grid-template-rows: minmax(0, 1fr) var(--dock-height); }
  /* Notices keep beside the dock, clear of its controls. */
  .view-pane, .notices { grid-area: 1 / 1; min-width: 0; min-height: 0; }
  .identity { display: flex; align-items: center; gap: var(--spacing-xs); min-inline-size: 0; }
  .case-button {
    display: inline-flex; align-items: center; gap: var(--spacing-xs); min-width: 0; max-width: 100%; min-height: var(--spacing-touch-h);
    padding: 0 var(--spacing-xs); font: var(--type-label); font-weight: var(--weight-emphasis);
  }
  .case-button img, .case-button :global(svg) { flex: none; }
  /* It points where the side bar goes. */
  .case-button > :global(svg:last-child) { rotate: -90deg; }
  .case-button[aria-expanded="true"] > :global(svg:last-child) { rotate: 90deg; }
  :global(:root[data-theme="dark"]) .case-button img { filter: brightness(0) invert(0.92); }
  .case-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .state-warning { display: inline-flex; flex: none; color: var(--color-warning); }
  .state-warning.error { color: var(--color-error); }
  @media (max-width: 767px) {
    .case-button { font: var(--type-compact); font-weight: var(--weight-emphasis); }
    .case-button > :global(svg:last-child) { width: 12px; }
  }
</style>
