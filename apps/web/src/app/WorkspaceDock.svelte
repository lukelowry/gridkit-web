<script module lang="ts">
  import type { TutorialTarget } from 'workspace';
  /** The tutorial steps done in each tab. A tab leads to its own, and the Dock button to them all. */
  export const tabSteps = {
    results: ['plot', 'voltages', 'angles', 'range', 'play', 'seek'], mappings: ['elevation', 'color'], events: ['fault'],
  } as const satisfies Record<string, readonly TutorialTarget[]>;
</script>
<script lang="ts">
  import { tick } from 'svelte';
  import type { Dock } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import { undocked } from '../network/network-host.svelte.js';
  import MappingsDock from '../network/mappings/MappingsDock.svelte';
  import { focusable } from '../page.js';
  import EventsDock from '../study/EventsDock.svelte';
  import MonitorsDock from '../study/MonitorsDock.svelte';
  import { fieldAt, focusField } from '../study/fields.svelte.js';
  import DockPanel from '../ui/DockPanel.svelte';
  import Lazy from '../ui/Lazy.svelte';
  import TabList from '../ui/TabList.svelte';
  import { tutorial } from '../ui/tutorial.js';
  import ResizeHandle from '../ui/ResizeHandle.svelte';

  let { areaWidth, areaHeight }: {
    areaWidth: number; areaHeight: number;
  } = $props();
  const workspace = getWorkspace(), { preferences, solver } = workspace, { simulation, study } = getSession();
  const run = $derived(simulation.run?.failed && !simulation.run.recorded ? null : simulation.run);
  const id = $props.id();
  const panels = [
    { id: 'results', label: 'Results', controls: id + '-results-panel', attach: tutorial(tabSteps.results) },
    { id: 'mappings', label: 'Mappings', controls: id + '-mappings-panel', attach: tutorial(tabSteps.mappings) },
    { id: 'events', label: 'Events', controls: id + '-events-panel', attach: tutorial(tabSteps.events) },
    { id: 'monitors', label: 'Monitors', controls: id + '-monitors-panel' },
  ] as const;
  type Panel = (typeof panels)[number]['id'];
  let open = $derived(!!run);
  // A new simulation brings Results forward. Changing tabs keeps the existing plot and editors mounted.
  let active = $derived<Panel | undefined>(run ? 'results' : undefined);
  const movable = $derived(areaWidth >= 720);
  const side = $derived(movable ? preferences.value.dockSide : 'bottom');
  let collapsed = $state(false);
  const folded = $derived(side === 'bottom' && collapsed);
  let width = $state(0), height = $state(0), tabWidth = $state(0), resultControls = $state(0);
  let preferredWidth = $state<number | null>(null), preferredHeight = $state<number | null>(null);
  let preview = $state<number | null>(null);

  const controls = $derived(active === 'results' && run ? resultControls : 0);
  const maxWidth = $derived(Math.max(320, areaWidth - 240));
  // On phones keep half the workspace for tables and forms. Never clip playback controls.
  const maxHeight = $derived(Math.max(controls, !movable && workspace.view !== 'network'
    ? areaHeight * .5 : areaHeight - Math.min(96, areaHeight * .25)));
  const minHeight = $derived(Math.max(controls, Math.min(240, areaHeight * .5)));
  const size = $derived(preview ?? Math.round(side === 'right'
    ? Math.min(maxWidth, Math.max(320, preferredWidth ?? Math.min(560, areaWidth * .32)))
    : Math.min(maxHeight, Math.max(minHeight, preferredHeight ?? Math.min(400, Math.max(areaHeight - 240, (areaHeight + controls) / 2))))));

  export function layout(): Dock {
    return !open ? undocked : side === 'right' ? { right: width, bottom: 0 } : { right: 0, bottom: height };
  }
  export function icon() { return side === 'bottom' ? 'dock-bottom' as const : 'dock-right' as const; }
  export function showing(panel?: Panel) { return open && (!panel || active === panel && !folded); }
  function select(panel: Panel) {
    open = true;
    active = panel;
    collapsed = false;
  }
  /** Brings `panel` forward, with focus on its tab. */
  async function show(panel: Panel) {
    select(panel);
    await tick();
    document.getElementById(id + '-' + panel)?.focus({ preventScroll: true });
  }
  export async function toggle() {
    if (open) close();
    else await show(active ?? 'mappings');
  }
  focusable('events', () => { void show('events'); });
  // The tabs that edit the solver file say, while one is showing, that no solver answers and what the file cannot run with.
  const solving = $derived(showing('events') || showing('monitors'));
  workspace.notices.watch(() => solving ? solver.error : '', () => ({ action: { label: 'Retry connection', run: () => { void solver.connect(); } } }));
  workspace.notices.watch(() => solving ? study.issues.map(study.format.issueLabel).join('\n') : '', () => {
    const path = study.issues[0]?.path;
    if (!path?.length) return {};
    return { action: { label: 'Show field', run: () => {
      const at = fieldAt(study, path);
      select(at.panel);
      void focusField(at.key);
    } } };
  });
  function close() {
    open = false;
    collapsed = false;
    workspace.focusView();
  }
</script>

{#if active}
  <div {id} class={['app-dock', side]} hidden={!open} style:--tabs-width={tabWidth + 'px'} bind:offsetWidth={width} bind:offsetHeight={height}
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
    <div class="tabs" bind:offsetWidth={tabWidth}>
      <TabList compact {id} label="Dock" options={panels} value={active} onchange={select} />
    </div>
    {#each panels as panel (panel.id)}
      <div class="panel" id={panel.controls} role="tabpanel" aria-labelledby="{id}-{panel.id}" hidden={active !== panel.id}>
        {#if panel.id === 'mappings'}
          <MappingsDock active={showing('mappings')} {side} {movable} bind:collapsed onclose={close} />
        {:else if panel.id === 'events'}
          <EventsDock {side} {movable} bind:collapsed onclose={close} />
        {:else if panel.id === 'monitors'}
          <MonitorsDock {side} {movable} bind:collapsed onclose={close} />
        {:else if run}
          <Lazy load={() => import('../results/ResultsDock.svelte')}>
            {#snippet children({ default: ResultsDock })}
              <ResultsDock {side} {movable} bind:collapsed bind:controls={resultControls} onclose={close} />
            {/snippet}
          </Lazy>
        {:else}
          <DockPanel label={panel.label} {side} {movable} bind:collapsed onclose={close}>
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
  .tabs { place-self: start; z-index: 1; padding: var(--spacing-xs) 0 0 var(--spacing-xs); }
  .empty { margin: auto; color: var(--color-text-3); }
</style>
