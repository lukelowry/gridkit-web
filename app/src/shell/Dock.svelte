<script lang="ts">
  import MappingsDock from 'mapping/MappingsDock.svelte';
  import PlotMappings from 'monitor/PlotMappings.svelte';
  import type ResultsDock from 'monitor/ResultsDock.svelte';
  import { undocked, type Dock } from 'network';
  import ConfigDock from 'study/ConfigDock.svelte';
  import { tick, untrack, type ComponentProps } from 'svelte';
  import ModelDock from 'table/ModelDock.svelte';
  import { mark } from 'ui';
  import DockPanel from 'ui/DockPanel.svelte';
  import Lazy from 'ui/Lazy.svelte';
  import ResizeHandle from 'ui/ResizeHandle.svelte';
  import TabList from 'ui/TabList.svelte';
  import { focusable } from '../focus.js';
  import { runDownloads } from '../menus.js';
  import type { CaseSession } from '../session.svelte.js';
  import type { Workspace } from '../workspace.svelte.js';
  import RunButton from './RunButton.svelte';

  let { workspace, session, areaWidth, areaHeight, menuIn }: {
    workspace: Workspace; session: CaseSession; areaWidth: number; areaHeight: number;
    /** The menus of the elements in its plot, or in its table. */
    menuIn: (from: 'monitor' | 'table') => ComponentProps<typeof ResultsDock>['onmenu'];
  } = $props();
  const { host, notices, preferences, solver } = untrack(() => workspace);
  const { monitor, network, plan, opened, simulation, study, tables, views } = untrack(() => session);
  // A run that failed before it recorded anything has nothing to show.
  const run = $derived(simulation.run?.failed && !simulation.run.recorded ? null : simulation.run);
  const id = $props.id();
  const panels = (['Config', 'Results', 'Mappings', 'Model'] as const).map(label => {
    const panel = label.toLowerCase() as Lowercase<typeof label>;
    return { id: panel, label, controls: `${id}-${panel}-panel`, attach: mark('dock:' + panel) };
  });
  type Panel = (typeof panels)[number]['id'];
  type Side = 'right' | 'bottom';
  let open = $derived(!!simulation.run);
  // A new run brings Results forward, and one with nothing to show Config. Changing tabs keeps the plot and the editors mounted.
  let active = $derived<Panel | undefined>(run ? 'results' : simulation.run ? 'config' : undefined);
  const movable = $derived(areaWidth >= 720);
  const side = $derived<Side>(movable ? preferences.value.dockSide : 'bottom');
  let collapsed = $state(false);
  const folded = $derived(side === 'bottom' && collapsed);
  let width = $state(0), height = $state(0), resultControls = $state(0);
  let preferredWidth = $state<number | null>(null), preferredHeight = $state<number | null>(null);
  let preview = $state<number | null>(null);
  let model = $state<ModelDock>();

  const controls = $derived(active === 'results' && run ? resultControls : 0);
  const maxWidth = $derived(Math.max(320, areaWidth - 240));
  // Never clip playback controls.
  const maxHeight = $derived(Math.max(controls, areaHeight - Math.min(96, areaHeight * .25)));
  const minHeight = $derived(Math.max(controls, Math.min(240, areaHeight * .5)));
  const size = $derived(preview ?? Math.round(side === 'right'
    ? Math.min(maxWidth, Math.max(320, preferredWidth ?? Math.min(560, areaWidth * .32)))
    : Math.min(maxHeight, Math.max(minHeight, preferredHeight ?? Math.min(400, Math.max(areaHeight - 240, (areaHeight + controls) / 2))))));

  /** What it covers of the network. */
  export const layout = (): Dock => !open ? undocked : side === 'right' ? { right: width, bottom: 0 } : { right: 0, bottom: height };
  export const showing = (panel?: Panel) => open && (!panel || active === panel && !folded);
  /** Brings `panel` forward, with focus on its tab. */
  async function show(panel: Panel) {
    open = true;
    active = panel;
    collapsed = false;
    await tick();
    document.getElementById(id + '-' + panel)?.focus({ preventScroll: true });
  }
  export async function toggle() {
    if (open) close();
    else await show(active ?? 'config');
  }
  // The button goes with its panel, so focus goes to the tab of Results.
  async function start() {
    session.run();
    await show('results');
  }
  async function stop() {
    await simulation.run?.stop();
    if (active === 'results') await show('results');
  }
  function close() {
    open = false;
    collapsed = false;
    host.focus('network');
  }
  $effect(() => focusable('config', () => { void show('config'); }));
  $effect(() => focusable('model', () => { void show('model').then(() => model?.focus()); }));
  notices.watch(() => showing('config') ? solver.error : '', () => ({ action: { label: 'Retry connection', run: () => { void solver.connect(); } } }));
  $effect(() => { monitor.shown = showing('results'); });
  $effect(() => { tables.shown = showing('model'); });
  const panel = $derived({ side, movable, onmove: (side: Side) => { preferences.set({ dockSide: side }); }, onclose: close });
</script>

{#snippet runner()}
  <RunButton busy={simulation.busy} blocker={session.blocker()} onrun={start} onstop={stop} />
{/snippet}
{#if active}
  <div {id} class={['app-dock', side]} hidden={!open} bind:offsetWidth={width} bind:offsetHeight={height}
    style:width={side === 'right' ? size + 'px' : undefined} style:height={side === 'bottom' && !folded ? size + 'px' : undefined}>
    {#if !folded}
      {#key side}
        <ResizeHandle edge={side === 'right' ? 'left' : 'top'} value={size}
          min={side === 'right' ? 320 : minHeight} max={side === 'right' ? maxWidth : maxHeight}
          controls={id} label={'Resize ' + active + (side === 'right' ? ' width' : ' height')}
          onpreview={value => { preview = value; }}
          oncommit={value => { if (side === 'right') preferredWidth = value; else preferredHeight = value; }}
          onreset={() => { if (side === 'right') preferredWidth = null; else preferredHeight = null; }} />
      {/key}
    {/if}
    <div class="tabs c-on-chrome">
      <TabList {id} label="Dock" options={panels} value={active} onchange={next => { active = next; collapsed = false; }} />
    </div>
    {#each panels as { id: name, label, controls } (name)}
      <div class="panel" id={controls} role="tabpanel" aria-labelledby="{id}-{name}" hidden={active !== name}>
        {#if name === 'config'}
          <ConfigDock {study} {plan} {runner} active={showing('config')} {...panel} bind:collapsed />
        {:else if name === 'mappings'}
          <MappingsDock groups={network.groups} look={network.look} active={showing('mappings')} {...panel} bind:collapsed />
        {:else if name === 'model'}
          <ModelDock bind:this={model} {opened} {tables} {views} onopen={session.open} onmenu={menuIn('table')} {...panel} bind:collapsed />
        {:else if run}
          <Lazy load={() => import('monitor/ResultsDock.svelte')}>
            {#snippet children({ default: ResultsDock })}
              <ResultsDock {monitor} onstop={simulation.busy ? stop : undefined} origin={session.origin} downloads={runDownloads(session, workspace)} ondiscard={() => { close(); session.discard(); }}
                selected={views.selected} hovered={views.hovered} onhover={ref => views.hover('monitor', ref)} onselect={session.pick} onopen={session.open} onmenu={menuIn('monitor')}
                {...panel} bind:collapsed bind:controls={resultControls} />
            {/snippet}
          </Lazy>
        {:else}
          <DockPanel {label} {...panel} bind:collapsed>
            <div class="c-toolbar"><PlotMappings {monitor} /></div>
            <p class="empty">No results</p>
          </DockPanel>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .app-dock { container-type: inline-size; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
  .panel, .tabs { grid-area: 1 / 1; }
  .panel { min-height: 0; min-width: 0; }
  .tabs { --tab-height: var(--workspace-header-height); place-self: start; z-index: 1; inline-size: calc(100% - var(--control-height) - var(--spacing-sm));
    overflow-x: auto; scrollbar-width: none; }
  .empty { margin: auto; color: var(--color-text-3); }
</style>
