<script module lang="ts">
  // The network view loads with the views around it, before a case opens into them.
  const networkModule = () => import('../network/NetworkView.svelte');
  networkModule().catch(() => {});
</script>

<script lang="ts">
  import { untrack } from 'svelte';
  import { errorMessage, individualLimit, viewLabels as labels, views, studyInputKinds,
    type StudyInputKind } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import { shortcutKey } from './shortcuts.js';
  import Lazy from '../ui/Lazy.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import CaseIssues from './CaseIssues.svelte';
  import CaseDetails from './CaseDetails.svelte';
  import TableActions from '../table/TableActions.svelte';
  import ElementTable from '../table/ElementTable.svelte';
  import Search from './Search.svelte';
  import ElementDialog from '../elements/ElementDialog.svelte';
  import Notice from '../ui/Notice.svelte';
  import type NetworkView from '../network/NetworkView.svelte';
  import NetworkOptions from '../network/NetworkOptions.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import WorkspaceDock from './WorkspaceDock.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu from '../ui/Menu.svelte';
  import Toasts from '../ui/Toasts.svelte';
  import AppShell from '../ui/AppShell.svelte';
  import leaf from '../assets/leaf.svg';
  import { configureRenderer } from '../ui/latkit.js';
  import SolverActions from '../study/SolverActions.svelte';
  import SolverView from '../study/SolverView.svelte';
  import { undocked } from '../network/network-host.svelte.js';
  import Tutorial from './Tutorial.svelte';
  import { tutorial } from '../ui/tutorial.js';

  const workspace = getWorkspace(), session = getSession(), { preferences, dialogs } = workspace, { simulation } = session;
  const pickers: Partial<Record<StudyInputKind, HTMLInputElement>> = {};
  let table = $state<ElementTable>();
  let solver = $state<SolverView>();
  let tableMatches = $state(0);
  let networkView = $state<NetworkView>();
  const network = $derived(networkView?.controls());
  let area = $state<HTMLElement>();
  let areaWidth = $state(0), areaHeight = $state(0);
  let panel = $state<WorkspaceDock>();
  const current = $derived(session.document);
  const view = $derived(workspace.view);
  const exporting = $derived(dialogs.showing('export'));
  const drawNetwork = $derived(view === 'network' || exporting);
  const denseLines = $derived.by(() => {
    const plot = simulation.run?.plot;
    return !!plot && !plot.groups && (plot.y ?? plot.x)!.channels.length > individualLimit;
  });
  $effect.pre(() => configureRenderer(preferences.site.budget ?? {}, denseLines));
  // Export needs the same live network and samples regardless of the current page.
  $effect.pre(() => {
    const currentRun = simulation.run;
    if (!currentRun) return;
    const fields = drawNetwork ? session.runNetwork.sampled : [];
    untrack(() => currentRun.sample(fields));
  });
  $effect(() => {
    const currentRun = simulation.run, network = drawNetwork, plot = panel?.showing('results') ?? true;
    untrack(() => currentRun?.draw(network, plot));
  });
  const dock = $derived(panel?.layout() ?? undocked);
</script>

<svelte:window onkeydowncapture={event => shortcutKey(workspace, event)} />

{#each studyInputKinds as kind (kind)}
  <input hidden type="file" multiple accept={`.${kind}.msgpack`} aria-label={`Open ${kind} files`} bind:this={pickers[kind]}
    onchange={event => {
      const files = [...event.currentTarget.files ?? []];
      event.currentTarget.value = '';
      session.importInputs(files, kind);
    }} />
{/each}

{#snippet appHeader()}
    <div class="identity">
      <Menu label="Case menu" groups={workspace.caseCommands(kind => pickers[kind]?.click())}>
        {#snippet trigger(popup, expanded)}
          {@const issues = session.partitionError ? [...session.stateIssues, session.partitionError] : session.stateIssues}
          <button type="button" class="case-button" aria-label={`Case menu, ${session.caseName}`} title={[session.caseName, ...issues].join('\n')}
            aria-describedby={`${popup}-issues`} aria-haspopup="menu" aria-expanded={expanded} popovertarget={popup}>
            <img src={leaf} alt="" width="20" height="20" />
            {#if issues.length}<span class={['state-warning', { error: !!session.stateError || !!session.partitionError }]}><Icon name="warning" /></span>{/if}
            <span class="case-name">{session.caseName}</span><Icon name="chevron" />
          </button>
          <span class="sr-only" id={`${popup}-issues`} role="status">{issues.join(' ')}</span>
        {/snippet}
      </Menu>
    </div>
    <div class="header-network" hidden={view !== 'network'}>
      {#if networkView && network}
        <div class="c-toolbar__group" role="group" aria-label="Network controls">
          <IconButton label="Results" icon="plot" aria-pressed={panel?.showing('results') ?? false}
            onclick={() => panel?.toggle('results')} />
          <IconButton label="Mappings" icon="mapping" aria-pressed={panel?.showing('mappings') ?? false}
            onclick={() => panel?.toggle('mappings')} {@attach tutorial('elevation', 'color')} />
          <NetworkOptions projection={network.projection} earth={network.earth} ready={network.ready} onproject={networkView.project} />
        </div>
      {/if}
    </div>
    {#if view === 'model'}
      <div class="header-table">
        {#if table}<TableActions {table} />{/if}
        <div class="header-search">
          {#key current}<Search matchCount={tableMatches} onnavigate={() => table?.focus()} />{/key}
        </div>
      </div>
    {:else if view === 'solver' && solver}
      <div class="header-solver" role="group" aria-label="Simulation controls"><SolverActions {solver} /></div>
    {/if}
{/snippet}
{#snippet appNavigation()}
    {#each views as item (item)}
      <button aria-label={labels[item]} title={labels[item]} aria-current={view === item ? 'page' : undefined}
        onclick={() => workspace.changeView(item)} {@attach tutorial(item)}>
        <Icon name={item} /><span>{labels[item]}</span>
      </button>
    {/each}
    <button class="export-trigger" aria-label="Export" title="Export" aria-haspopup="dialog" aria-expanded={exporting}
      disabled={!network?.exportable} onclick={workspace.openExport}><Icon name="export" /><span class="mobile-action-label">Export</span></button>
    <button class="tutorials-trigger" aria-label="Tutorials" title="Tutorials" aria-haspopup="dialog" aria-expanded={dialogs.showing('tutorials')}
      onclick={workspace.openTutorials}><Icon name="tutorial" /><span class="mobile-action-label">Tutorials</span></button>
    <button class="preferences-trigger" aria-label="Settings" title="Settings" aria-haspopup="dialog"
      aria-expanded={dialogs.showing('preferences')} onclick={workspace.openPreferences}><Icon name="settings" /><span class="mobile-action-label">Settings</span></button>
{/snippet}
{#snippet appDock()}
  <WorkspaceDock bind:this={panel} {areaWidth} {areaHeight} />
{/snippet}
<AppShell header={appHeader} navigation={appNavigation} dock={appDock}>
  <div class="view-area" bind:this={area} bind:clientWidth={areaWidth} bind:clientHeight={areaHeight} style:--dock-height="{dock.bottom}px" style:--dock-width="{dock.right}px">
    <div class="view-pane" hidden={!drawNetwork} inert={view !== 'network'}>
      <!-- Rendering that fails stays in its views: the tables, dialogs, and files keep working. -->
      <svelte:boundary>
        <Lazy load={networkModule}>
          {#snippet children({ default: NetworkView })}<NetworkView bind:this={networkView} active={drawNetwork} {dock} />{/snippet}
        </Lazy>
        {#snippet failed(error, reset)}
          <Notice message={'Rendering is unavailable. ' + errorMessage(error)} action={{ label: 'Retry', run: reset }} />
        {/snippet}
      </svelte:boundary>
    </div>
    {#if view === 'model'}
      <div class="view-pane table-pane">
        <ElementTable bind:this={table} name={workspace.tableName} onresults={total => { tableMatches = total; }} />
      </div>
    {/if}
    <div class="view-pane" hidden={view !== 'solver'}>
      {#if workspace.solverVisited}<SolverView bind:this={solver} />{/if}
    </div>
    <Toasts />
  </div>
</AppShell>
<Tutorial stage={area} />
{#each dialogs.shown as dialog (dialog)}
  {#if dialog.kind === 'preferences'}
    <Lazy load={() => import('./PreferencesDialog.svelte')} dialog={{ label: 'Settings', onclose: () => dialogs.close('preferences') }}>
      {#snippet children({ default: PreferencesDialog })}<PreferencesDialog onclose={() => dialogs.close('preferences')} />{/snippet}
    </Lazy>
  {:else if dialog.kind === 'case'}
    <CaseDetails onclose={() => dialogs.close('case')} />
  {:else if dialog.kind === 'element'}
    {#key current}<ElementDialog ref={dialog.ref} onclose={() => dialogs.close('element')} />{/key}
  {:else if dialog.kind === 'export'}
    {@const close = () => dialogs.close('export')}
    <Lazy load={() => import('../network/export/ExportDialog.svelte')} dialog={{ label: 'Export', onclose: close }}>
      {#snippet children({ default: ExportDialog })}
        {#if network?.request}
          <ExportDialog request={network.request} name={session.caseName + ' network'} onclose={close} />
        {:else}
          <Dialog label="Export" closeLabel="Close export" compact onclose={close}>
            <p role="status">{network?.fault ? 'Network unavailable.' : 'Preparing network…'}</p>
          </Dialog>
        {/if}
      {/snippet}
    </Lazy>
  {:else if dialog.kind === 'issues'}
    <CaseIssues issues={dialog.issues} onclose={() => dialogs.close('issues')} />
  {/if}
{/each}

{#if workspace.menu}
  {@const shown = workspace.menu}
  {#key shown}<Menu label={shown.label} at={shown.at} groups={shown.groups} onclose={() => { if (workspace.menu === shown) workspace.menu = null; }} />{/key}
{/if}

<style>
  /* Measure the full workspace for dock limits. Its first grid cell is the space beside or above the dock. */
  .view-area { container: workspace / size; display: grid;
    grid-template-columns: minmax(0, 1fr) var(--dock-width); grid-template-rows: minmax(0, 1fr) var(--dock-height); }
  .view-pane { grid-area: 1 / 1; min-width: 0; min-height: 0; }
  /* Keep the export canvas measurable without covering the page that opened it. */
  .view-pane[inert] { opacity: 0; }
  .table-pane { display: flex; flex-direction: column; }
  .identity { display: flex; align-items: center; gap: var(--spacing-xs); min-inline-size: 0; }
  .case-button {
    display: inline-flex; align-items: center; gap: var(--spacing-xs); min-width: 0; max-width: 100%; min-height: var(--spacing-touch-h);
    padding: 0 var(--spacing-xs); font: var(--type-label); font-weight: var(--weight-emphasis);
  }
  .case-button img, .case-button :global(svg) { flex: none; }
  :global(:root[data-theme="dark"]) .case-button img { filter: brightness(0) invert(0.92); }
  .case-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .state-warning { display: inline-flex; flex: none; color: var(--color-warning); }
  .state-warning.error { color: var(--color-error); }
  @media (max-width: 767px) {
    .case-button { gap: var(--spacing-2xs); padding-inline: var(--spacing-2xs); font: var(--type-compact); font-weight: var(--weight-emphasis); }
    .case-button > :global(svg:last-child) { width: 12px; }
  }
</style>
