<script lang="ts">
  import { untrack } from 'svelte';
  import { errorMessage, isTable, viewLabels as labels, views, type Command, type Dock, type TableName } from '@gridkit/workspace';
  import { getSession, getWorkspace } from '../context.js';
  import { shortcutKey } from './shortcuts.js';
  import Lazy from '../ui/Lazy.svelte';
  import CaseIssues from './CaseIssues.svelte';
  import CaseDetails from './CaseDetails.svelte';
  import TableActions from '../table/TableActions.svelte';
  import ElementTable from '../table/ElementTable.svelte';
  import Search from './Search.svelte';
  import ElementDialog from '../elements/ElementDialog.svelte';
  import Notice from '../ui/Notice.svelte';
  import type NetworkView from '../rendering/NetworkView.svelte';
  import NetworkOptions from '../rendering/NetworkOptions.svelte';
  import MappingList from '../mappings/MappingList.svelte';
  import ScaleList from '../mappings/ScaleList.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu from '../ui/Menu.svelte';
  import Toasts from '../ui/Toasts.svelte';
  import AppShell from '../ui/AppShell.svelte';
  import leaf from '../assets/leaf.svg';
  import { configureRenderer } from '../ui/latkit.js';
  import SolverActions from '../simulation/SolverActions.svelte';
  import SolverView from '../simulation/SolverView.svelte';
  import ResizeHandle from '../ui/ResizeHandle.svelte';
  import { undocked } from '../rendering/network-host.svelte.js';

  let { openActions }: { openActions: readonly Command[] } = $props();
  const workspace = getWorkspace(), session = getSession(), { preferences, dialogs } = workspace, { simulation } = session;
  /** The narrowest workspace with room for the results at its side: their least width, and a view's beside them. */
  const sideDockMin = 720;
  let table = $state<ElementTable>();
  let solver = $state<SolverView>();
  let tableMatches = $state(0);
  let networkView = $state<NetworkView>();
  /** Whether the view shown has drawn something the rail's Export can export. */
  let exportable = $state(false);
  let areaWidth = $state(0), areaHeight = $state(0), dockWidth = $state(0), dockHeight = $state(0);
  let resultsWidth = $state<number | null>(null), resultsHeight = $state<number | null>(null);
  let dockPreview = $state<number | null>(null);
  let resultsCollapsed = $state(false);
  const resultsId = $props.id();
  // The GPU's limits, as the deployment sets them: applied here alone, whenever they change.
  $effect(() => configureRenderer(preferences.site.budget ?? {}));
  const run = $derived(simulation.run);
  const current = $derived(session.document);
  const view = $derived(workspace.view);
  /** The table the pane shows: State's, or Model's while any other view is shown. */
  const tableName = $derived<TableName>(view === 'state' ? 'state' : 'model');
  // The State table reads what the run records of the class it shows, at the time shown, only while it is shown.
  $effect(() => {
    const shown = run, target = view === 'state' ? workspace.tableTarget : null;
    untrack(() => shown?.showValues(target));
  });
  const opened = $derived(session.case);
  const busy = $derived(workspace.busy);
  // The results dock where they were put, at the side only while a view keeps room beside them.
  const side = $derived(preferences.value.resultsDock === 'right' && areaWidth >= sideDockMin ? 'right' : 'bottom');
  $effect(() => {
    const shown = run, network = view === 'network', plot = side === 'right' || !resultsCollapsed;
    untrack(() => shown?.draw(network, plot));
  });
  const maxDockWidth = $derived(Math.max(320, areaWidth - 240));
  // Forms and tables keep at least half the phone workspace while results are open.
  const maxDockHeight = $derived(Math.max(0, areaWidth < sideDockMin && view !== 'network'
    ? areaHeight * .5 : areaHeight - Math.min(96, areaHeight * .25)));
  const minDockHeight = $derived(Math.min(240, maxDockHeight));
  const resultsSize = $derived(dockPreview ?? Math.round(side === 'right'
    ? Math.min(maxDockWidth, Math.max(320, resultsWidth ?? Math.min(560, areaWidth * .32)))
    : Math.min(maxDockHeight, Math.max(minDockHeight, resultsHeight ?? 400))));
  const dock = $derived<Dock>(!opened || !run ? undocked : side === 'right' ? { right: dockWidth, bottom: 0 } : { right: 0, bottom: dockHeight });
</script>

<svelte:window onkeydowncapture={event => shortcutKey(workspace, event)} />

{#snippet appHeader()}
    <div class="identity">
      <Menu label="Case menu" groups={workspace.caseCommands(openActions)}>
        {#snippet trigger(popup, expanded)}
          {@const issues = session.stateIssues}
          <button type="button" class="case-button" aria-label={`Case menu, ${session.caseName}`} title={[session.caseName, ...issues].join('\n')}
            aria-describedby={`${popup}-issues`} aria-haspopup="menu" aria-expanded={expanded} popovertarget={popup}>
            <img src={leaf} alt="" width="20" height="20" />
            {#if issues.length}<span class={['state-warning', { error: !!session.stateError }]}><Icon name="warning" /></span>{/if}
            <span class="case-name">{session.caseName}</span><Icon name="chevron" />
          </button>
          <span class="sr-only" id={`${popup}-issues`} role="status">{issues.join(' ')}</span>
        {/snippet}
      </Menu>
    </div>
    <div class="header-network" hidden={view !== 'network'}>
      {#if networkView}
        {@const network = networkView.controls()}
        <div class="c-toolbar__group" role="group" aria-label="Network controls">
          {#key session.mappings}
            <ScaleList ready={network.ready} scale={network.scale} />
            <MappingList />
          {/key}
          <NetworkOptions projection={network.projection} earth={network.earth} ready={network.ready} onproject={networkView.project} />
        </div>
      {/if}
    </div>
    {#if isTable(view)}
      <div class="header-table">
        {#if table}<TableActions {table} choices={table.classes()} bind:selectedClass={workspace.tableClass} />{/if}
        <div class="header-search">
          {#key current}<Search bind:query={workspace.query} matchCount={tableMatches} onnavigate={() => table?.focus()} />{/key}
        </div>
      </div>
    {:else if view === 'solver' && solver}
      <div class="header-solver" role="group" aria-label="Simulation controls"><SolverActions {solver} /></div>
    {/if}
{/snippet}
{#snippet appNavigation()}
    {#each views as item (item)}
      <button aria-label={labels[item]} title={labels[item]} aria-current={view === item ? 'page' : undefined}
        disabled={busy} onclick={() => workspace.changeView(item)}>
        <Icon name={item} /><span>{labels[item]}</span>
      </button>
    {/each}
    <button class="export-trigger" aria-label="Export" title="Export" aria-haspopup="dialog" aria-expanded={dialogs.showing('export')}
      disabled={busy || !exportable} onclick={() => networkView?.exportShown()}><Icon name="export" /><span class="mobile-action-label">Export</span></button>
    <button class="preferences-trigger" aria-label="Settings" title="Settings" aria-haspopup="dialog"
      aria-expanded={dialogs.showing('preferences')} onclick={workspace.openPreferences}><Icon name="settings" /><span class="mobile-action-label">Settings</span></button>
{/snippet}
{#snippet appDock()}
  {#if run}
    <div id={resultsId} class={['app-dock', side]} bind:offsetWidth={dockWidth} bind:offsetHeight={dockHeight}
      style:width={side === 'right' ? `${resultsSize}px` : undefined}
      style:height={side === 'bottom' && !resultsCollapsed ? `${resultsSize}px` : undefined}>
      {#if side === 'right' || !resultsCollapsed}
        {#key side}
          <ResizeHandle edge={side === 'right' ? 'left' : 'top'} value={resultsSize}
            min={side === 'right' ? 320 : minDockHeight} max={side === 'right' ? maxDockWidth : maxDockHeight}
            controls={resultsId} label={side === 'right' ? 'Resize results width' : 'Resize results height'}
            onpreview={size => { dockPreview = size; }}
            oncommit={size => { if (side === 'right') resultsWidth = size; else resultsHeight = size; }}
            onreset={() => { if (side === 'right') resultsWidth = null; else resultsHeight = null; }} />
        {/key}
      {/if}
      <Lazy load={() => import('../simulation/ResultsDock.svelte')}>
        {#snippet children({ default: ResultsDock })}<ResultsDock {side} bind:collapsed={resultsCollapsed}
        onclose={() => { simulation.close(); workspace.focusView(); }}
        ondock={areaWidth >= sideDockMin ? next => preferences.set('resultsDock', next) : undefined} />{/snippet}
      </Lazy>
    </div>
  {/if}
{/snippet}
{#if opened}
<AppShell header={appHeader} navigation={appNavigation} dock={run ? appDock : undefined} {busy}>
    <div class="view-area" bind:clientWidth={areaWidth} bind:clientHeight={areaHeight} style:--dock-height="{dock.bottom}px" style:--dock-width="{dock.right}px">
        {#key session.mappings}
          <div class="view-pane" class:behind-results={!preferences.value.resultsPinned} hidden={view !== 'network'}>
            <!-- Rendering that fails stays in its views: the tables, dialogs, and files keep working. -->
            <svelte:boundary>
              <Lazy load={() => import('../rendering/NetworkView.svelte')}>
                {#snippet children({ default: NetworkView })}<NetworkView bind:this={networkView} bind:exportable active={view === 'network'} {dock} />{/snippet}
              </Lazy>
              {#snippet failed(error)}
                <Notice message={'Rendering is unavailable. ' + errorMessage(error)} />
              {/snippet}
            </svelte:boundary>
          </div>
          {#if isTable(view)}
          <div class="view-pane table-pane">
            <ElementTable bind:this={table} settings={tableName === 'state' ? session.stateTable : preferences.modelTable} name={tableName} label={labels[tableName]} state={session.inspected} frame={run?.values ?? null} target={workspace.tableTarget}
              columns={session.columns[tableName]} selected={workspace.lookup(workspace.selected) ?? null}
              query={workspace.query} onresults={total => { tableMatches = total; }} onselect={workspace.choose} onopen={workspace.openElement}
              onmenu={(entry, at) => workspace.openMenu(entry, at, tableName)} />
          </div>
          {/if}
          <div class="view-pane" hidden={view !== 'solver'}>
            {#if workspace.solverVisited}<SolverView bind:this={solver} />{/if}
          </div>
        {/key}
      <Toasts />
    </div>
</AppShell>
{/if}
{#each dialogs.shown as dialog (dialog)}
  {#if dialog.kind === 'preferences'}
    <Lazy load={() => import('./PreferencesDialog.svelte')} dialog={{ label: 'Settings', onclose: () => dialogs.close('preferences') }}>
      {#snippet children({ default: PreferencesDialog })}<PreferencesDialog onclose={() => dialogs.close('preferences')} />{/snippet}
    </Lazy>
  {:else if dialog.kind === 'case' && opened}
    <CaseDetails value={current.info} disabled={busy} onclose={() => dialogs.close('case')} ondownload={workspace.downloadCase} />
  {:else if dialog.kind === 'element'}
    {#key current}<ElementDialog document={current} ref={dialog.ref} state={session.inspected} onclose={() => dialogs.close('element')} />{/key}
  {:else if dialog.kind === 'export'}
    <Lazy load={() => import('../rendering/ExportDialog.svelte')} dialog={{ label: 'Export', onclose: () => dialogs.close('export') }}>
      {#snippet children({ default: ExportDialog })}<ExportDialog request={dialog.request} name={dialog.name} onclose={() => dialogs.close('export')} />{/snippet}
    </Lazy>
  {:else if dialog.kind === 'issues'}
    <CaseIssues issues={session.issues} lookup={workspace.lookup} onclose={() => dialogs.close('issues')}
      onopen={ref => { dialogs.close('issues'); if (ref) workspace.openElement(ref); else workspace.open({ kind: 'case' }); }}
      ondownload={() => { dialogs.close('issues'); void workspace.download(session.caseDownload, 'Case'); }} />
  {/if}
{/each}

{#if workspace.menu}
  {@const shown = workspace.menu}
  {#key shown}<Menu label={shown.label} at={shown.at} groups={shown.groups} onclose={() => { if (workspace.menu === shown) workspace.menu = null; }} />{/key}
{/if}

<style>
  /* Measure the full workspace for dock limits. Its first grid cell is the space beside or above results. */
  .view-area { container: workspace / size; display: grid;
    grid-template-columns: minmax(0, 1fr) var(--dock-width); grid-template-rows: minmax(0, 1fr) var(--dock-height); }
  .view-pane { grid-area: 1 / 1; min-width: 0; min-height: 0; }
  .behind-results { grid-area: 1 / 1 / -1 / -1; }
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
