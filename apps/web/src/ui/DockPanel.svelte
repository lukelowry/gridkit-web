<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Command, MenuGroups, Preferences, TutorialTarget } from 'workspace';
  import { getWorkspace } from '../context.js';
  import OptionsMenu from './OptionsMenu.svelte';
  import { tutorial } from './tutorial.js';

  let { label, side, movable, collapsed = $bindable(false), toolbarHeight = $bindable(0),
    options = [], step, children, onclose }: {
    /** Its tab's name. */
    label: string; side: Preferences['dockSide']; movable: boolean;
    collapsed?: boolean; toolbarHeight?: number;
    /** What its tab offers, between the dock's layout and its closing. */
    options?: MenuGroups;
    /** The tutorial step done in its options. */
    step?: TutorialTarget;
    children: Snippet; onclose: () => void;
  } = $props();
  const { preferences } = getWorkspace();
  const menu = $derived.by<MenuGroups>(() => {
    const layout: Command[] = [];
    if (movable) {
      const right = side === 'bottom';
      layout.push({ label: right ? 'Dock right' : 'Dock bottom', icon: right ? 'dock-right' : 'dock-bottom',
        run: () => preferences.set('dockSide', right ? 'right' : 'bottom') });
    }
    if (side === 'bottom') layout.push({ label: collapsed ? 'Expand dock' : 'Collapse dock',
      icon: collapsed ? 'up' : 'chevron', run: () => { collapsed = !collapsed; } });
    return [layout, ...options, [{ label: 'Close dock', icon: 'close', run: onclose }]];
  });
</script>

<section class={['dock-panel', side]} aria-label={label}>
  <div class="dock-toolbar" bind:offsetHeight={toolbarHeight}>
    <OptionsMenu label={label + ' options'} groups={menu} {@attach tutorial(step)} />
  </div>
  <div class="dock-content" hidden={collapsed && side === 'bottom'}>{@render children()}</div>
</section>

<style>
  .dock-panel { display: flex; flex-direction: column; min-inline-size: 0; min-block-size: 0; height: 100%;
    container: dock / inline-size; background: var(--color-surface-1); font: var(--type-compact); }
  .bottom { border-top: 1px solid var(--color-border); }
  .right { border-left: 1px solid var(--color-border); }
  .dock-toolbar { display: flex; flex: none; align-items: center; justify-content: flex-end;
    min-height: calc(var(--control-height) + var(--spacing-xs)); padding: var(--spacing-2xs) var(--spacing-xs) var(--spacing-2xs) var(--tabs-width);
    background: var(--color-surface-2); }
  .dock-content { display: flex; flex: 1; flex-direction: column; min-height: 0; overflow: hidden; }
</style>
