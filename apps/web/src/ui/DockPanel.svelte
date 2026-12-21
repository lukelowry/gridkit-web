<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Command, MenuGroups, MenuItem, Preferences } from 'workspace';
  import { getWorkspace } from '../context.js';
  import OptionsMenu from './OptionsMenu.svelte';
  import { tutorial } from './tutorial.js';

  let { panel, side, movable, collapsed = $bindable(false), toolbarHeight = $bindable(0),
    actions, options = [], children, onclose }: {
    panel: 'results' | 'mappings'; side: Preferences['dockSide']; movable: boolean;
    collapsed?: boolean; toolbarHeight?: number;
    actions?: Snippet; options?: MenuItem[]; children: Snippet; onclose: () => void;
  } = $props();
  const { preferences } = getWorkspace();
  const results = $derived(panel === 'results');
  const menu = $derived.by<MenuGroups>(() => {
    const layout: Command[] = [];
    const name = results ? 'monitor' : 'mappings';
    if (movable) {
      const right = side === 'bottom';
      layout.push({ label: right ? 'Dock right' : 'Dock bottom', icon: right ? 'dock-right' : 'dock-bottom',
        run: () => preferences.set('dockSide', right ? 'right' : 'bottom') });
    }
    if (side === 'bottom') layout.push({ label: (collapsed ? 'Expand ' : 'Collapse ') + name,
      icon: collapsed ? 'up' : 'chevron', run: () => { collapsed = !collapsed; } });
    return [layout, options, [{ label: 'Close dock', icon: 'close', run: onclose }]];
  });
</script>

<section class={['dock-panel', side]} aria-label={results ? 'Simulation' : 'Mappings'}>
  <div class="dock-toolbar" bind:offsetHeight={toolbarHeight}>
    {@render actions?.()}
    <OptionsMenu label={results ? 'Monitor options' : 'Mappings options'} groups={menu} {@attach tutorial(results ? 'range' : undefined)} />
  </div>
  <div class="dock-content" hidden={collapsed && side === 'bottom'}>{@render children()}</div>
</section>

<style>
  .dock-panel { display: flex; flex-direction: column; min-inline-size: 0; min-block-size: 0; height: 100%;
    container: dock / inline-size; background: var(--color-surface-1); font: var(--type-compact); }
  .bottom { border-top: 1px solid var(--color-border); }
  .right { border-left: 1px solid var(--color-border); }
  .dock-toolbar { display: flex; flex: none; align-items: center; justify-content: flex-end; gap: var(--spacing-2xs);
    min-height: calc(var(--control-height) + var(--spacing-xs)); padding: var(--spacing-2xs) var(--spacing-xs) var(--spacing-2xs) var(--tabs-width);
    background: var(--color-surface-2); }
  @container dock (max-width: 22rem) {
    .dock-toolbar:has(:global(.c-select)) {
      padding-inline-start: var(--spacing-2xs);
      padding-block-start: calc(var(--control-height) + var(--spacing-sm));
    }
  }
  .dock-content { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: hidden; }
</style>
