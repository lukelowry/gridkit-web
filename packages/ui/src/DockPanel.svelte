<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { MenuGroups } from './menu.js';
  import OptionsMenu from './OptionsMenu.svelte';
  import { mark } from './marks.js';

  let { label, side, movable, toolbarHeight = $bindable(0), options = [], mark: name, rail, children, onmove, onclose }: {
    /** Its tab's name. */
    label: string; side: 'right' | 'bottom'; movable: boolean;
    toolbarHeight?: number;
    /** What its tab offers, between the dock's layout and its closing. */
    options?: MenuGroups;
    /** What the button of its options is marked with. */
    mark?: string;
    /** The buttons down the right of what its tab shows. */
    rail?: Snippet;
    children: Snippet; onmove: (side: 'right' | 'bottom') => void; onclose: () => void;
  } = $props();
  const other = $derived(side === 'right' ? 'bottom' : 'right');
  const menu = $derived<MenuGroups>([movable ? [{ label: 'Dock ' + other, icon: `dock-${other}`, run: () => onmove(other) }] : [], ...options,
    [{ label: 'Close dock', icon: 'close', run: onclose }]]);
</script>

<section class={['dock-panel', side]} aria-label={label}>
  <div class="dock-toolbar" bind:offsetHeight={toolbarHeight}>
    <OptionsMenu label={label + ' options'} groups={menu} class="c-on-chrome" {@attach mark(name)} />
  </div>
  <div class="dock-body">
    <div class="dock-content">{@render children()}</div>
    {#if rail}<div class="dock-rail">{@render rail()}</div>{/if}
  </div>
</section>

<style>
  .dock-panel { display: flex; flex-direction: column; min-inline-size: 0; min-block-size: 0; height: 100%; background: var(--color-surface-1); font: var(--type-compact); }
  .dock-toolbar { display: flex; flex: none; align-items: center; justify-content: flex-end;
    min-block-size: var(--workspace-header-height); padding-inline-end: var(--spacing-xs); background: var(--color-chrome); }
  .dock-body { display: flex; flex: 1; min-height: 0; }
  .dock-content { display: flex; flex: 1; flex-direction: column; min-width: 0; min-height: 0; overflow: hidden; container: dock / inline-size; }
  /* In line with the button of the options above it. */
  .dock-rail { display: flex; flex: none; flex-direction: column; gap: var(--spacing-sm); padding: var(--spacing-xs); overflow: hidden auto; scrollbar-width: none; }
</style>
