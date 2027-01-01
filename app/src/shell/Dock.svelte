<script lang="ts">
  import MappingsDock from 'mapping/MappingsDock.svelte';
  import type ResultsDock from 'monitor/ResultsDock.svelte';
  import ResultsRail from 'monitor/ResultsRail.svelte';
  import type { Dock } from 'network';
  import ConfigDock from 'study/ConfigDock.svelte';
  import { tick, untrack, type ComponentProps } from 'svelte';
  import { cubicInOut } from 'svelte/easing';
  import { Tween } from 'svelte/motion';
  import ModelDock from 'table/ModelDock.svelte';
  import { mark } from 'ui';
  import DockPanel from 'ui/DockPanel.svelte';
  import IconButton from 'ui/IconButton.svelte';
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
  const { appearance, host, notices, preferences, solver } = untrack(() => workspace);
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

  /** How much of it shows, from 0 to 1, as it opens from the page's edge and closes to it. */
  const shown = new Tween(untrack(() => Number(open)), { easing: cubicInOut });
  let settled = Promise.resolve();
  $effect(() => {
    const duration = untrack(() => appearance.motion) === 'reduce' ? 0 : open ? 240 : 200;
    settled = shown.set(Number(open), { duration });
  });
  const moving = $derived(shown.current !== Number(open));
  /** What it covers of the network, which keeps to its edge as it moves. */
  export const layout = (): Dock => side === 'right' ? { right: width * shown.current, bottom: 0 } : { right: 0, bottom: height * shown.current };
  const showing = (panel: Panel) => open && active === panel;
  /** Brings `panel` forward, with focus on its tab. */
  async function show(panel: Panel) {
    open = true;
    active = panel;
    await tick();
    document.getElementById(id + '-' + panel)?.focus({ preventScroll: true });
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
  /** Closes it as it is: what it shows stays until it has gone. */
  async function close() {
    open = false;
    host.focus('network');
    await tick();
    await settled;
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
<!-- While it is closed, its options open it. Docked right, it opens from under them, and they stay where they are. -->
{#if !open || moving}
  <IconButton label="Open dock" icon="more" class="app-dock-open c-on-chrome" style={side === 'bottom' ? `opacity: ${1 - shown.current}` : undefined}
    onclick={() => show(active ?? 'config')} {@attach mark('dock')} />
{/if}
{#if active}
  <div {id} class={['app-dock', side, { moving }]} hidden={!open && !moving} inert={!open} style:--away="{100 * (1 - shown.current)}%" bind:offsetWidth={width} bind:offsetHeight={height}
    style:width={side === 'right' ? size + 'px' : undefined} style:height={side === 'bottom' ? size + 'px' : undefined}>
    {#key side}
      <ResizeHandle edge={side === 'right' ? 'left' : 'top'} value={size}
        min={side === 'right' ? 320 : minHeight} max={side === 'right' ? maxWidth : maxHeight}
        controls={id} label={'Resize ' + active + (side === 'right' ? ' width' : ' height')}
        onpreview={value => { preview = value; }}
        oncommit={value => { if (side === 'right') preferredWidth = value; else preferredHeight = value; }}
        onreset={() => { if (side === 'right') preferredWidth = null; else preferredHeight = null; }} />
    {/key}
    <div class="tabs c-on-chrome" {@attach mark(!open || moving ? undefined : 'dock')}>
      <TabList {id} label="Dock" options={panels} value={active} onchange={next => { active = next; }} />
    </div>
    {#each panels as { id: name, label, controls } (name)}
      <div class="panel" id={controls} role="tabpanel" aria-labelledby="{id}-{name}" hidden={active !== name}>
        {#if name === 'config'}
          <ConfigDock {study} {plan} {runner} active={showing('config')} {...panel} />
        {:else if name === 'mappings'}
          <MappingsDock groups={network.groups} look={network.look} active={showing('mappings')} {...panel} />
        {:else if name === 'model'}
          <ModelDock bind:this={model} {opened} {tables} {views} onopen={session.open} onmenu={menuIn('table')} {...panel} />
        {:else if run}
          <Lazy load={() => import('monitor/ResultsDock.svelte')}>
            {#snippet children({ default: ResultsDock })}
              <ResultsDock {monitor} onstop={simulation.busy ? stop : undefined} origin={session.origin} downloads={runDownloads(session, workspace)} ondiscard={() => close().then(session.discard)}
                selected={views.selected} hovered={views.hovered} onhover={ref => views.hover('monitor', ref)} onselect={session.pick} onopen={session.open} onmenu={menuIn('monitor')}
                {...panel} bind:controls={resultControls} />
            {/snippet}
          </Lazy>
        {:else}
          <DockPanel {label} {...panel}>
            {#snippet rail()}<ResultsRail {monitor} />{/snippet}
            <p class="c-empty">No results</p>
          </DockPanel>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<style>
  .app-dock { container-type: inline-size; display: grid; grid-template: minmax(0, 1fr) / minmax(0, 1fr); }
  /* It opens from the page's edge, as the side bar does. */
  .moving.right { clip-path: inset(0 0 0 var(--away)); }
  .moving.bottom { translate: 0 var(--away); clip-path: inset(0 0 var(--away) 0); }
  .panel, .tabs { grid-area: 1 / 1; }
  .panel { min-height: 0; min-width: 0; }
  .tabs { --tab-height: var(--workspace-header-height); place-self: start; z-index: 1; inline-size: calc(100% - var(--control-height) - var(--spacing-sm));
    overflow-x: auto; scrollbar-width: none; }
  .c-empty { margin: auto; }
</style>
