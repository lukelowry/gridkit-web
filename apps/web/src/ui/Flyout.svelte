<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import { trackFloating } from './floating.js';
  import Icon from './Icon.svelte';
  // A row, of a panel, that opens a panel of its own beside it, as SubmenuRow opens a menu: a click or ArrowRight opens it, and
  // Escape, or ArrowLeft from anything but a field, returns here. The browser keeps one such panel open at a time.
  let { label, width, disabled = false, children, panel, ...button }: Omit<HTMLButtonAttributes, 'children' | 'disabled' | 'onclick' | 'onkeydown'> & {
    /** The panel's name. */
    label: string; width?: number; disabled?: boolean | undefined;
    /** What the row shows; its chevron follows. */
    children: Snippet;
    panel: Snippet;
  } = $props();
  let row = $state<HTMLButtonElement>(), popup = $state<HTMLDivElement>(), open = $state(false);
  /** Moves focus into the panel: onto what is chosen in it, else its first control. */
  function enter() {
    const visible = (selector: string) => [...popup!.querySelectorAll<HTMLElement>(selector)].find(element => element.checkVisibility());
    (visible('input:checked:not(:disabled)') ?? visible('button:not(:disabled), input:not(:disabled), select:not(:disabled)') ?? popup)?.focus({ preventScroll: true });
  }
  function mount(node: HTMLDivElement) {
    const cleanup = trackFloating(node, () => row!, 'side');
    node.showPopover();
    enter();
    return cleanup;
  }
  function close() { open = false; row?.focus({ preventScroll: true }); }
</script>

<button type="button" {...button} class={['c-action', button.class]} bind:this={row} aria-haspopup="dialog" aria-expanded={open}
  aria-disabled={disabled || undefined} onclick={() => { if (!disabled) open = !open; }}
  onkeydown={event => {
    if (event.key !== 'ArrowRight' || disabled) return;
    event.preventDefault();
    if (open) enter(); else open = true;
  }}>{@render children()}<span class="c-action__chevron"><Icon name="chevron" /></span></button>
{#if open && row}
  <!-- Within the popup the row is in, the browser keeps that popup open while this one is. -->
  <div class="c-popover" popover="auto" role="dialog" tabindex="-1" aria-label={label} style:width={width === undefined ? undefined : width + 'px'}
    bind:this={popup} {@attach mount}
    onkeydown={event => {
      const field = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
      if ((event.target as Element).closest('[role="dialog"]') !== popup) return;
      if (event.key === 'Escape' || event.key === 'ArrowLeft' && !field) { event.preventDefault(); event.stopPropagation(); close(); }
    }}
    ontoggle={event => { if (event.newState === 'closed' && event.currentTarget === popup) open = false; }}>
    {@render panel()}
  </div>
{/if}
