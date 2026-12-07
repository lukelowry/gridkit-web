<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { caseCommands, openMenu as menuAt, shortcutKey } from './commands.js';
  import { caseDownload, download } from './downloads.js';
  import { isTable, views, viewLabels as labels, Workspace, type ElementViewName } from './workspace.svelte.js';
  import { derivedOutput } from '../simulation/derived.js';
  import { sampledName } from '../simulation/sampled.js';
  import type { TableName } from '../preferences/definitions.js';
  import Lazy from '../ui/Lazy.svelte';
  import CaseIssues from './CaseIssues.svelte';
  import CaseDetails from './CaseDetails.svelte';
  import TableActions from '../table/TableActions.svelte';
  import ElementTable from '../table/ElementTable.svelte';
  import Search from './Search.svelte';
  import ElementDialog from '../elements/ElementDialog.svelte';
  import Notice from '../ui/Notice.svelte';
  import { errorMessage } from '../ui/errors.js';
  import type NetworkView from '../rendering/NetworkView.svelte';
  import ProjectionPicker from '../rendering/ProjectionPicker.svelte';
  import MappingList from '../mappings/MappingList.svelte';
  import ScaleList from '../mappings/ScaleList.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu from '../ui/Menu.svelte';
  import type { Command } from '../ui/menu.js';
  import Toasts from '../ui/Toasts.svelte';
  import { clearNotice, notify, watchNotice } from '../ui/toasts.svelte.js';
  import AppShell from '../ui/AppShell.svelte';
  import leaf from '../assets/leaf.svg';
  import { monitorIssue, monitorOptions, resultPolicy } from '../preferences/renderer.js';
  import { defaultMarks } from '../domain/views.js';
  import { resolveMappings } from '../mappings/resolve.js';
  import { configureRenderer, rendererStartup } from '../ui/latkit.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { Simulation } from '../simulation/simulation.svelte.js';
  import SolverActions from '../simulation/SolverActions.svelte';
  import SolverView from '../simulation/SolverView.svelte';

  import ResizeHandle from '../ui/ResizeHandle.svelte';
  import type { ColorScale } from '../ui/ramps.js';
  import { undocked, type Dock } from '../rendering/network-host.svelte.js';
  import LeaveCase from './LeaveCase.svelte';
  import type { Solver } from '@gridkit/solver';
  import type { Dialogs } from './dialogs.svelte.js';
  import type { Connection } from '../services/connection.svelte.js';

  let { client, preferences, stack, openActions, focusWelcome, settings }: {
    client: Connection<Solver>; preferences: PreferencesState; stack: Dialogs; openActions: readonly Command[];
    focusWelcome: () => void; settings: Promise<void> | undefined;
  } = $props();
  const simulation = new Simulation(untrack(() => client), () => resultPolicy(preferences.site));
  rendererStartup(untrack(() => settings));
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
  let colorScale = $state.raw<ColorScale | null>(null);
  // The GPU's limits, as the deployment sets them: applied here alone, whenever they change.
  $effect(() => configureRenderer(preferences.site.budget ?? {}, preferences.site.deadlineMs));
  export const workspace = new Workspace({
    get simulation() { return simulation; },
    get preferences() { return preferences; },
    focusTable: () => table?.focus(),
    focusSolver: () => solver?.focus(),
    focusWelcome: () => focusWelcome(),
    solverInvalid: () => solver?.controls().invalid ?? false,
  }, untrack(() => stack));
  const { caseSession, open, openPreferences, openExport, lookup, runStudy, choose, chooseOnCanvas, openElement, changeView,
    downloadCase } = workspace;
  const { showing, close, pending } = workspace.dialogs;
  const openMenu = (ref: Parameters<typeof menuAt>[1], at: { x: number; y: number }, from: ElementViewName, local?: readonly Command[]) => menuAt(workspace, ref, at, from, local);
  const run = $derived(simulation.run);
  const shown = $derived(simulation.shown);
  const current = $derived(caseSession.document);
  const dialogs = $derived(stack.shown);
  const menu = $derived(workspace.menu);
  const view = $derived(workspace.view);
  /** The table the pane shows: State's, or Model's while any other view is shown. */
  const tableName = $derived<TableName>(view === 'state' ? 'state' : 'model');
  // The State table reads what the run records of the class it shows, at the time shown, only while it is shown.
  $effect(() => {
    const session = run, target = view === 'state' ? workspace.tableTarget : null;
    const outputs = target ? caseSession.stateTable.get(workspace.tableClass).columns.flatMap(column => {
      const output = sampledName(column.key);
      return column.visible && output && derivedOutput(output) ? [output] : [];
    }) : [];
    untrack(() => session?.showValues(target, outputs));
  });
  const selected = $derived(workspace.selected);
  const hovered = $derived(workspace.hovered);
  const entries = $derived(workspace.entries);
  const issues = $derived(workspace.issues);
  watchNotice(() => monitorIssue(preferences.plot));
  watchNotice(() => caseSession.stateError);
  watchNotice(() => simulation.preparationError);
  const monitor = $derived(monitorOptions(preferences.site.plot, preferences.plot));
  const caseOpen = $derived(caseSession.opened);
  const busy = $derived(workspace.busy);
  // The results dock where they were put, at the side only while a view keeps room beside them.
  const side = $derived(preferences.value.resultsDock === 'right' && areaWidth >= sideDockMin ? 'right' : 'bottom');
  $effect(() => {
    const session = run, network = view === 'network', plot = side === 'right' || !resultsCollapsed;
    untrack(() => session?.draw(network, plot));
  });
  $effect(() => {
    const session = run, settings = monitor;
    untrack(() => session?.configureMonitor(settings));
  });
  const maxDockWidth = $derived(Math.max(320, areaWidth - 240));
  // Forms and tables keep at least half the phone workspace while results are open.
  const maxDockHeight = $derived(Math.max(0, areaWidth < sideDockMin && view !== 'network'
    ? areaHeight * .5 : areaHeight - Math.min(96, areaHeight * .25)));
  const minDockHeight = $derived(Math.min(240, maxDockHeight));
  const resultsSize = $derived(dockPreview ?? Math.round(side === 'right'
    ? Math.min(maxDockWidth, Math.max(320, resultsWidth ?? Math.min(560, areaWidth * .32)))
    : Math.min(maxDockHeight, Math.max(minDockHeight, resultsHeight ?? 400))));
  const dock = $derived<Dock>(!caseOpen || !run ? undocked : side === 'right' ? { right: dockWidth, bottom: 0 } : { right: 0, bottom: dockHeight });
  onDestroy(() => {
    stack.shown.find(dialog => dialog.kind === 'leaveCase')?.answer(false);
    simulation.close();
  });
  // A failed run offers its log. Its log comes after its failure, so the notice takes the link when it does. A run that recorded
  // nothing leaves nothing to show, so its results close then, its log still offered here.
  $effect(() => {
    const current = run, message = current?.error;
    if (current && (!message || message === current.openingError)) { untrack(() => clearNotice('simulation')); return; }
    if (!current || !message) return;
    const log = current.artifacts.find(artifact => artifact.name === 'log');
    untrack(() => {
      notify(message, { key: 'simulation', ...log && 'href' in log && { link: { label: 'Download log', href: log.href, file: log.file } } });
      if (current.failed && !current.recorded && log && !simulation.shown && simulation.run === current) simulation.close();
    });
  });
  function beforeUnload(event: BeforeUnloadEvent) {
    if (!workspace.closeWarnings.length) return;
    event.preventDefault();
    event.returnValue = '';
  }
</script>

<svelte:window onbeforeunload={beforeUnload} onkeydowncapture={event => shortcutKey(workspace, event)} />

{#snippet appHeader()}
    <div class="identity">
      <Menu label="Case menu" groups={caseCommands(workspace, openActions)}>
        {#snippet trigger(popup, expanded)}
          {@const issues = caseSession.stateIssues}
          <button type="button" class="case-button" aria-label={`Case menu, ${workspace.caseName}`} title={[workspace.caseName, ...issues].join('\n')}
            aria-describedby={`${popup}-issues`} aria-haspopup="menu" aria-expanded={expanded} popovertarget={popup} disabled={busy}>
            <img src={leaf} alt="" width="20" height="20" />
            {#if issues.length}<span class={['state-warning', { error: !!caseSession.stateError }]}><Icon name="warning" /></span>{/if}
            <span class="case-name">{workspace.caseName}</span><Icon name="chevron" />
          </button>
          <span class="sr-only" id={`${popup}-issues`} role="status">{issues.join(' ')}</span>
        {/snippet}
      </Menu>
    </div>
    <div class="header-network" hidden={view !== 'network'}>
      {#if networkView}
        {@const network = networkView.controls()}
        <div class="c-toolbar__group" role="group" aria-label="Network controls">
          {#key caseSession.mappings}
            {@const plan = workspace.run ? workspace.runNetwork : workspace.caseNetwork}
            <ScaleList mappings={caseSession.mappings} {plan} run={workspace.run} ready={network.ready} />
            <MappingList mappings={caseSession.mappings} {plan} run={workspace.run} />
          {/key}
          <ProjectionPicker projection={network.projection} earth={network.earth} ready={network.ready} onproject={networkView.project} />
        </div>
      {/if}
    </div>
    {#if isTable(view)}
      <div class="header-table">
        {#if table}<TableActions {table} {entries} bind:selectedClass={workspace.tableClass} />{/if}
        <div class="header-search">
          {#key current}<Search bind:query={workspace.query} matchCount={tableMatches} onnavigate={() => table?.focus()} />{/key}
        </div>
      </div>
    {:else if view === 'solver' && solver}
      <div class="header-solver" role="group" aria-label="Simulation controls"><SolverActions {solver} session={caseSession} {run} /></div>
    {/if}
{/snippet}
{#snippet appNavigation()}
    {#each views as item (item)}
      <button aria-label={labels[item]} title={labels[item]} aria-current={view === item ? 'page' : undefined}
        disabled={busy} onclick={() => changeView(item)}>
        <Icon name={item} /><span>{labels[item]}</span>
      </button>
    {/each}
    <button class="export-trigger" aria-label="Export" title="Export" aria-haspopup="dialog" aria-expanded={showing('export')}
      disabled={busy || !exportable} onclick={() => networkView?.exportShown()}><Icon name="export" /><span class="mobile-action-label">Export</span></button>
    <button class="preferences-trigger" aria-label="Settings" title="Settings" aria-haspopup="dialog"
      aria-expanded={showing('preferences')} onclick={() => openPreferences()}><Icon name="settings" /><span class="mobile-action-label">Settings</span></button>
{/snippet}
<!-- The results lie over the views' foot, or at their side from the top, beside the header: a canvas keeps its size and nothing on
     it moves, and the table makes room. -->
{#snippet appDock()}
  {#if run}
    <div id={resultsId} class={['app-dock', side]} bind:offsetWidth={dockWidth} bind:offsetHeight={dockHeight}
      style:width={side === 'right' ? `${resultsSize}px` : undefined}
      style:height={side === 'bottom' && !resultsCollapsed ? `${resultsSize}px` : undefined}>
      {#if side === 'right' || !resultsCollapsed}
        <ResizeHandle edge={side === 'right' ? 'left' : 'top'} value={resultsSize}
          min={side === 'right' ? 320 : minDockHeight} max={side === 'right' ? maxDockWidth : maxDockHeight}
          controls={resultsId} label={side === 'right' ? 'Resize results width' : 'Resize results height'}
          onpreview={size => { dockPreview = size; }}
          oncommit={size => { if (side === 'right') resultsWidth = size; else resultsHeight = size; }}
          onreset={() => { if (side === 'right') resultsWidth = null; else resultsHeight = null; }} />
      {/if}
      <Lazy load={() => import('../simulation/ResultsDock.svelte')}>
        {#snippet children({ default: ResultsDock })}<ResultsDock {shown} latest={run} source={workspace.runSource} {preferences} {monitor} {side} {selected} {hovered} onselect={chooseOnCanvas} onhover={ref => workspace.hover('plot', ref)} bind:collapsed={resultsCollapsed} scale={colorScale}
        onclose={() => { simulation.close(); void workspace.focusView(); }}
        ondock={areaWidth >= sideDockMin ? next => preferences.set('resultsDock', next) : undefined} />{/snippet}
      </Lazy>
    </div>
  {/if}
{/snippet}
{#if caseOpen}
<AppShell header={appHeader} navigation={appNavigation} dock={run ? appDock : undefined} {busy}>
    <div class="view-area" bind:clientWidth={areaWidth} bind:clientHeight={areaHeight} style:--dock-height="{dock.bottom}px" style:--dock-width="{dock.right}px">
        {#key current}
          <div class="view-pane" hidden={view !== 'network'}>
            <!-- Rendering that fails stays in its views: the tables, dialogs, and files keep working. -->
            <svelte:boundary>
              <Lazy load={() => import('../rendering/NetworkView.svelte')}>
                {#snippet children({ default: NetworkView })}<NetworkView bind:this={networkView} base={workspace.caseNetwork} runPlan={workspace.runNetwork} bind:exportable document={current} values={caseSession.values} active={view === 'network'} {selected} {hovered} onhover={ref => workspace.hover('network', ref)} {preferences}
                run={shown?.document === current ? shown : null} submitted={run?.document === current ? run : null} {dock} onscale={next => { colorScale = next; }}
                onselect={chooseOnCanvas} onopen={openElement} onmenu={(ref, at, local) => openMenu(ref, at, 'network', local)}
                onexport={openExport} />{/snippet}
              </Lazy>
              {#snippet failed(error)}
                <Notice message={'Rendering is unavailable. ' + errorMessage(error)} />
              {/snippet}
            </svelte:boundary>
          </div>
          <div class="view-pane content-pane table-pane" hidden={!isTable(view)}>
            <ElementTable document={current} bind:this={table} settings={tableName === 'state' ? caseSession.stateTable : preferences.modelTable} name={tableName} label={labels[tableName]} {entries} target={workspace.tableTarget}
              columns={workspace.columns[tableName]} active={isTable(view)} selected={lookup(selected) ?? null} {preferences}
              query={workspace.query} onresults={total => { tableMatches = total; }} onselect={choose} onopen={openElement}
              onmenu={(entry, at) => openMenu(entry, at, tableName)} />
          </div>
          <div class="view-pane content-pane" hidden={view !== 'solver'}>
            {#if workspace.solverVisited}
            <SolverView bind:this={solver} document={current} bind:study={() => caseSession.study, next => caseSession.updateStudy(next)}
              canRun={workspace.canRun} busy={simulation.busy}
              unavailableReason={caseSession.stateError || (caseSession.state && !caseSession.values ? 'Reading the starting state…' : '') || simulation.solver.error || (simulation.solver.status === 'connecting' ? 'Connecting to solver…' : '')}
              connectionError={simulation.solver.error}
              onretry={simulation.solver.status === 'unreachable' && !simulation.solver.pending ? () => { void simulation.solver.connect(); } : undefined}
              onrun={() => { runStudy(); }} onstop={() => simulation.cancel()} />
            {/if}
          </div>
        {/key}
      <Toasts />
    </div>
</AppShell>
{/if}
{#each dialogs as dialog (dialog)}
  {@const onpending = (value: boolean) => { if (value) pending.add(dialog); else pending.delete(dialog); }}
  {#if dialog.kind === 'preferences'}
    <Lazy load={() => import('./PreferencesDialog.svelte')} dialog={{ label: 'Settings', onclose: () => close('preferences') }}>
      {#snippet children({ default: PreferencesDialog })}<PreferencesDialog {preferences} marks={resolveMappings(defaultMarks(), { site: preferences.site.network }, target => current.fields(target)).marks}
      engine={simulation.solver.value?.engine ?? {}} {onpending} onclose={() => close('preferences')} />{/snippet}
    </Lazy>
  {:else if dialog.kind === 'case' && caseOpen}
    <CaseDetails value={current.info} disabled={busy} onclose={() => close('case')} ondownload={downloadCase} />
  {:else if dialog.kind === 'element'}
    {#key current}<ElementDialog document={current} ref={dialog.ref} values={caseSession.values} onclose={() => close('element')} />{/key}
  {:else if dialog.kind === 'export'}
    <Lazy load={() => import('../rendering/ExportDialog.svelte')} dialog={{ label: 'Export', onclose: () => close('export') }}>
      {#snippet children({ default: ExportDialog })}<ExportDialog request={dialog.request} name={dialog.name} {preferences} onclose={() => close('export')} />{/snippet}
    </Lazy>
  {:else if dialog.kind === 'leaveCase'}
    <LeaveCase name={workspace.caseName} next={dialog.next} warnings={dialog.warnings} session={caseSession} {run}
      invalid={workspace.solverInvalid} answer={dialog.answer} />
  {:else if dialog.kind === 'issues'}
    <CaseIssues {issues} {lookup} onclose={() => close('issues')}
      onopen={ref => { close('issues'); if (ref) openElement(ref); else open({ kind: 'case' }); }} ondownload={() => { close('issues'); void download(caseDownload(caseSession), 'Case'); }} />
  {/if}
{/each}

{#if menu}
  {@const shown = menu}
  {#key shown}<Menu label={shown.label} at={shown.at} groups={shown.groups} onclose={() => { if (workspace.menu === shown) workspace.menu = null; }} />{/key}
{/if}

<style>
  .view-area { container: workspace / size; }
  .content-pane { width: calc(100% - var(--dock-width, 0px)); height: calc(100% - var(--dock-height, 0px)); }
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
