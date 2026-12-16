<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import Menu from './Menu.svelte';
  import type { MenuGroups } from '@gridkit/workspace';
  // A row, of a menu or a panel, that opens a menu beside it: a click or ArrowRight opens it, and its ArrowLeft returns here. The
  // browser keeps one such menu open at a time.
  let { label, groups, disabled = false, onleave, children, ...button }: Omit<HTMLButtonAttributes, 'children' | 'disabled' | 'onclick' | 'onkeydown'> & {
    /** The menu's name. */
    label: string; groups: MenuGroups; disabled?: boolean | undefined;
    /** Leaves the menu this row is in as well, once a command of its own menu runs or Tab leaves it. */
    onleave?: (() => void) | undefined;
    /** What the row shows; its chevron follows. */
    children: Snippet;
  } = $props();
  let row = $state<HTMLButtonElement>(), menu = $state<Menu>(), open = $state(false);
</script>

<button type="button" {...button} class={['c-action', button.class]} bind:this={row} aria-haspopup="menu" aria-expanded={open}
  aria-disabled={disabled || undefined} onclick={() => { if (!disabled) open = !open; }}
  onkeydown={event => {
    if (event.key !== 'ArrowRight' || disabled) return;
    event.preventDefault();
    if (open) menu?.focus(); else open = true;
  }}>{@render children()}<span class="c-action__chevron"><Icon name="chevron" /></span></button>
{#if open && row}
  <!-- Within the popup the row is in, the browser keeps that popup open while this menu is. -->
  <Menu bind:this={menu} {label} {groups} parent={row} {onleave} onclose={() => { open = false; }} />
{/if}
