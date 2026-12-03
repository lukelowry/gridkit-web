<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { openMenu as menuAt, shortcutKey } from './commands.js';
  import { isTable, views, viewLabels as labels, Workspace, type ElementViewName } from './workspace.svelte.js';
  import { frequencySignal } from '../simulation/frequency.js';
  import { sampledName } from '../simulation/sampled.js';
  import type { TableName } from '../preferences/definitions.js';
  import Lazy from '../ui/Lazy.svelte';
  import CaseIssues from './CaseIssues.svelte';
  import CaseDetails from './CaseDetails.svelte';
  import TableActions from '../table/TableActions.svelte';
  import ElementTable from '../table/ElementTable.svelte';
  import StatePicker from './StatePicker.svelte';
  import Search from './Search.svelte';
  import ElementDialog from '../elements/ElementDialog.svelte';
  import Notice from '../ui/Notice.svelte';
  import { errorMessage, reload, replaced } from '../ui/errors.js';
  import type NetworkView from '../rendering/NetworkView.svelte';
  import ProjectionPicker from '../rendering/ProjectionPicker.svelte';
  import MappingList from '../mappings/MappingList.svelte';
  import Icon from '../ui/Icon.svelte';
  import Menu from '../ui/Menu.svelte';
  import type { MenuItem } from '../ui/menu.js';
  import Toasts from '../ui/Toasts.svelte';
  import { clearNotice, notify, toasts, watchNotice } from '../ui/toasts.svelte.js';
  import Welcome from './Welcome.svelte';
  import AppShell from '../ui/AppShell.svelte';
  import HeaderSelect from '../ui/HeaderSelect.svelte';
  import leaf from '../assets/leaf.svg';
  import { monitorIssue, monitorOptions } from '../preferences/renderer.js';
  import { defaultMarks } from '../domain/views.js';
  import { resolveMappings } from '../mappings/resolve.js';
  import { configureRenderer } from '../ui/latkit.js';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import type { Simulation } from '../simulation/simulation.svelte.js';
  import SolverActions from '../simulation/SolverActions.svelte';
  import SolverView from '../simulation/SolverView.svelte';

  import ResizeHandle from '../ui/ResizeHandle.svelte';
  import type { ColorScale } from '../ui/ramps.js';
  import { undocked, type Dock } from '../rendering/network-host.svelte.js';
  import LibraryDialog from '../library/LibraryDialog.svelte';
  import Dialog from '../ui/Dialog.svelte';
  import type { Library } from '@gridkit/library';
  import type { Connection } from '../services/connection.svelte.js';

  let { simulation, library, preferences }: { preferences: PreferencesState; simulation: Simulation; library: Connection<Library> } = $props();
  /** The narrowest workspace with room for the results at its side: their least width, and a view's beside them. */
  const sideDockMin = 720;
  let picker: HTMLInputElement;
  let welcome = $state<Welcome>();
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
  watchNotice(() => preferences.issue);
  const workspace = new Workspace({
    get simulation() { return simulation; },
    networkLayers: () => preferences.networkLayers,
    focusTable: () => table?.focus(),
    focusSolver: () => solver?.focus(),
    focusWelcome: () => welcome?.focus(),
    solverInvalid: () => solver?.controls().invalid ?? false,
  });
  const { caseSession, dialogs: stack, open, openPreferences, openExport, lookup, runStudy, choose, chooseOnCanvas, openElement, changeView,
    closeCase, openFiles, openCase, offerStates, download, downloadCaseFile } = workspace;
  const { showing, close, pending } = stack;
  const openMenu = (ref: Parameters<typeof menuAt>[1], at: { x: number; y: number }, from: ElementViewName, local?: MenuItem[]) => menuAt(workspace, ref, at, from, local);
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
    const outputs = target ? preferences.table('state', workspace.tableClass).columns.flatMap(column => {
      const output = sampledName(column.key);
      return column.visible && output && frequencySignal(output) ? [output] : [];
    }) : [];
    untrack(() => session?.showValues(target, outputs));
  });
  const selected = $derived(workspace.selected);
  const hovered = $derived(workspace.hovered);
  const notice = $derived(workspace.notice);
  const entries = $derived(workspace.entries);
  const issues = $derived(workspace.issues);
  const geographic = $derived(workspace.geographic);
  watchNotice(() => monitorIssue(preferences.plot));
  watchNotice(() => caseSession.stateError);
  const monitor = $derived(monitorOptions(preferences.site.plot, preferences.plot));
  const caseOpen = $derived(caseSession.opened);
  const busy = $derived(workspace.busy);
  const openActions = $derived.by(() => {
    const actions: MenuItem[] = [];
    if (library.status !== 'absent') {
      const connecting = library.status === 'connecting';
      actions.push({ label: 'Open from library…', icon: 'library', popup: 'dialog', busy: connecting,
        disabled: busy || connecting, run: () => open({ kind: 'library', library, label: 'Library' }) });
    }
    actions.push({ label: 'Open files…', icon: 'open', disabled: busy, run: () => picker.click() });
    return actions;
  });
  /** Files dropped on the page open as files picked together do. */
  function dropped(event: DragEvent) {
    const files = [...event.dataTransfer?.files ?? []];
    if (!files.length) return;
    event.preventDefault();
    if (!busy) void openFiles(files);
  }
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
  // Publish theme tokens before canvas effects read their computed palette.
  $effect.pre(() => {
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.dataset.motion = preferences.motion;
    document.documentElement.dataset.contrast = preferences.contrast;
  });
  // A failed run offers its log. Its log comes after its failure, so the notice takes the link when it does. A run that recorded
  // nothing leaves nothing to show, so its results close then, its log still offered here.
  $effect(() => {
    const current = run, message = current?.error;
    if (current && !message) { untrack(() => clearNotice('simulation')); return; }
    if (!current || !message) return;
    const log = current.artifacts.find(artifact => artifact.name === 'log');
    untrack(() => {
      notify(message, { key: 'simulation', ...log && 'href' in log && { link: { label: 'Download log', href: log.href, file: log.file } } });
      if (current.failed && !current.recorded && log && !simulation.shown && simulation.run === current) simulation.close();
    });
  });
  // After any error, say once if the site was redeployed since this page loaded.
  let outdated = false;
  $effect(() => {
    if (outdated || !toasts.some(toast => toast.tone === 'error')) return;
    void replaced().then(yes => {
      if (!yes || outdated) return;
      outdated = true;
      notify('GridKit Web was updated since this page opened.', { key: 'replaced', action: reload });
    });
  });
  function beforeUnload(event: BeforeUnloadEvent) {
    if (!workspace.closeWarnings.length) return;
    event.preventDefault();
    event.returnValue = '';
  }
</script>

<svelte:head><title>GridKit</title></svelte:head>
<svelte:window onbeforeunload={beforeUnload} onkeydowncapture={event => shortcutKey(workspace, event)}
  ondragover={event => { if (event.dataTransfer?.types.includes('Files')) event.preventDefault(); }} ondrop={dropped} />
<input hidden type="file" multiple accept=".json" aria-label="Open case files" bind:this={picker}
  onchange={event => {
    const files = [...event.currentTarget.files ?? []];
    event.currentTarget.value = '';
    if (files.length) void openFiles(files);
  }} />

{#snippet appHeader()}
    <div class="identity">
      <Menu label="Case menu" groups={[openActions, [
        { label: 'Case information', icon: 'info', popup: 'dialog', run: () => open({ kind: 'case' }) },
        { label: 'Download case', icon: 'download', run: download },
      ], [{ label: 'Close case', icon: 'close', run: closeCase }]]}>
        {#snippet trigger(popup, expanded)}
          <HeaderSelect text={workspace.caseName} class="case-button" aria-label={`Case menu, ${workspace.caseName}`} title={workspace.caseName}
            aria-haspopup="menu" aria-expanded={expanded} popovertarget={popup} disabled={busy}>
            <img src={leaf} alt="" width="20" height="20" />
          </HeaderSelect>
        {/snippet}
      </Menu>
      <StatePicker document={current} caseFile={caseSession.file} states={caseSession.states} from={caseSession.state}
        values={caseSession.values} error={caseSession.stateError} disabled={busy} onstate={next => caseSession.useState(next)}
        onstatefiles={files => { void offerStates(files); }} />
    </div>
    <div class="header-network" hidden={view !== 'network'}>
      {#if networkView}
        {@const network = networkView.controls()}
        <div class="c-toolbar__group" role="group" aria-label="Network controls">
          <MappingList marks={network.marks} inherited={network.inherited} document={current} state={caseSession.values} {preferences} />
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
      <div class="header-solver" role="group" aria-label="Simulation controls"><SolverActions {solver} {run} /></div>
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
        {#snippet children({ default: ResultsDock })}<ResultsDock {shown} job={run} {preferences} {monitor} {side} {selected} {hovered} onselect={chooseOnCanvas} onhover={ref => workspace.hover('plot', ref)} bind:collapsed={resultsCollapsed} scale={colorScale}
        onclose={() => { simulation.close(); void workspace.focusView(); }}
        ondock={areaWidth >= sideDockMin ? next => preferences.set('resultsDock', next) : undefined} />{/snippet}
      </Lazy>
    </div>
  {/if}
{/snippet}
<p class="sr-only" role="status">{busy ? 'Opening case…' : notice}</p>
<AppShell header={caseOpen ? appHeader : undefined} navigation={caseOpen ? appNavigation : undefined}
  dock={caseOpen && run ? appDock : undefined} {busy}>
    <div class="view-area" bind:clientWidth={areaWidth} bind:clientHeight={areaHeight} style:--dock-height="{dock.bottom}px" style:--dock-width="{dock.right}px">
      {#if !caseOpen}
        <Welcome bind:this={welcome} actions={openActions} />
      {:else}
        {#key current}
          <div class="view-pane" hidden={view !== 'network'}>
            <!-- Rendering that fails stays in its views: the tables, dialogs, and files keep working. -->
            <svelte:boundary>
              <Lazy load={() => import('../rendering/NetworkView.svelte')}>
                {#snippet children({ default: NetworkView })}<NetworkView bind:this={networkView} bind:exportable document={current} state={caseSession.values} {geographic} active={view === 'network'} {selected} {hovered} onhover={ref => workspace.hover('network', ref)} {preferences}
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
            <ElementTable document={current} bind:this={table} name={tableName} label={labels[tableName]} {entries} target={workspace.tableTarget}
              columns={workspace.columns[tableName]} active={isTable(view)} selected={lookup(selected) ?? null} {preferences}
              query={workspace.query} onresults={total => { tableMatches = total; }} onselect={choose} onopen={openElement}
              onmenu={(entry, at) => openMenu(entry, at, tableName)} />
          </div>
          <div class="view-pane content-pane" hidden={view !== 'solver'}>
            {#if workspace.solverVisited}
            <SolverView bind:this={solver} document={current} bind:study={() => caseSession.study, next => caseSession.updateStudy(next)}
              caseFile={caseSession.file} from={caseSession.state}
              canRun={workspace.canRun} busy={simulation.busy}
              unavailableReason={simulation.solver.error || (simulation.solver.status === 'connecting' ? 'Connecting to solver…' : '')}
              connectionError={simulation.solver.error}
              onretry={simulation.solver.status === 'unreachable' && !simulation.solver.pending ? () => { void simulation.solver.connect(); } : undefined}
              onrun={() => { runStudy(); }} onstop={() => simulation.run?.cancel()} />
            {/if}
          </div>
        {/key}
      {/if}
      <Toasts />
    </div>
</AppShell>
{#each dialogs as dialog (dialog)}
  {@const onpending = (value: boolean) => { if (value) pending.add(dialog); else pending.delete(dialog); }}
  {#if dialog.kind === 'preferences'}
    <Lazy load={() => import('./PreferencesDialog.svelte')} dialog={{ label: 'Settings', onclose: () => close('preferences') }}>
      {#snippet children({ default: PreferencesDialog })}<PreferencesDialog {preferences} marks={resolveMappings(defaultMarks(current.targets), { site: preferences.site.network }, target => current.fields(target)).marks}
      engine={simulation.solver.value?.engine ?? {}} {onpending} onclose={() => close('preferences')} />{/snippet}
    </Lazy>
  {:else if dialog.kind === 'case' && caseOpen}
    <CaseDetails value={current.info} disabled={busy} onclose={() => close('case')} ondownload={download} />
  {:else if dialog.kind === 'element'}
    <ElementDialog document={current} ref={dialog.ref} state={caseSession.values} onclose={() => close('element')} />
  {:else if dialog.kind === 'export'}
    <Lazy load={() => import('../rendering/ExportDialog.svelte')} dialog={{ label: 'Export', onclose: () => close('export') }}>
      {#snippet children({ default: ExportDialog })}<ExportDialog request={dialog.request} name={dialog.name} {preferences} onclose={() => close('export')} />{/snippet}
    </Lazy>
  {:else if dialog.kind === 'library'}
    <LibraryDialog library={dialog.library} label={dialog.label} onclose={() => { if (!caseSession.busy) close('library'); }}
      oncase={openCase} />
  {:else if dialog.kind === 'leaveCase'}
    <Dialog label={`Close “${workspace.caseName}”?`} compact onclose={() => dialog.answer(false)}>
      <div class="case-warnings">
        {#each dialog.warnings as warning (warning)}<p>{warning}</p>{/each}
      </div>
      {#snippet footer()}
        <button type="button" onclick={() => dialog.answer(false)}>Keep case open</button>
        <button type="button" class="primary" onclick={() => dialog.answer(true)}>Close case</button>
      {/snippet}
    </Dialog>
  {:else if dialog.kind === 'issues'}
    <CaseIssues {issues} {lookup} onclose={() => close('issues')}
      onopen={ref => { close('issues'); if (ref) openElement(ref); else open({ kind: 'case' }); }} ondownload={() => { close('issues'); void downloadCaseFile(); }} />
  {/if}
{/each}

{#if menu}
  {@const shown = menu}
  {#key shown}<Menu label={shown.label} at={shown.at} groups={shown.groups} onclose={() => { if (workspace.menu === shown) workspace.menu = null; }} />{/key}
{/if}

<style>
  .case-warnings { display: grid; gap: var(--spacing-xs); padding: var(--spacing-md); }
  .case-warnings p { margin: 0; }
  .view-area { container: workspace / size; }
  .content-pane { width: calc(100% - var(--dock-width, 0px)); height: calc(100% - var(--dock-height, 0px)); }
  .table-pane { display: flex; flex-direction: column; }
</style>
