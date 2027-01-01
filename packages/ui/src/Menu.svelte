<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Command, MenuGroups, MenuItem } from './menu.js';
  import { trackFloating } from './floating.js';
  import { reveal, rove } from './focus.js';
  import Icon from './Icon.svelte';
  import Flyout from './Flyout.svelte';
  import SubmenuRow from './SubmenuRow.svelte';
  import { mark } from './marks.js';
  /** Where a menu opens. */
  type Anchor =
    /** Under the trigger it renders, or at its side. */
    | { trigger: Snippet<[string, boolean]>; align?: 'start' | 'end' | 'side' }
    /** As the side bar its trigger pops out: from under the header to the foot of the page, over the workspace. */
    | { trigger: Snippet<[string, boolean]>; sidebar: true }
    /** At a point, as a context menu. */
    | { at: { readonly x: number; readonly y: number } }
    /**
     * Beside the row of a panel or a menu that opened it, which ArrowLeft returns to; `onleave` leaves that menu as well, once a
     * command runs or Tab leaves.
     */
    | { parent: HTMLButtonElement; onleave?: (() => void) | undefined };
  let { label, groups, onclose, ...anchor }: { label: string; groups: MenuGroups; onclose?: () => void } & Anchor = $props();
  const id = $props.id();
  const shown = $derived(groups.map(group => 'items' in group ? group : { items: group, label: undefined }).filter(group => group.items.length));
  const items = () => [...popup.querySelectorAll<HTMLButtonElement>(':scope > [role="menu"] > .c-options > button[role^="menuitem"]')];
  let wrapper = $state<HTMLDivElement>();
  let popup: HTMLDivElement;
  let flyout = $state.raw<{ item: Extract<MenuItem, { panel: Snippet }>; row: HTMLButtonElement }>();
  let expanded = $state(false), opener: Element | null = null, closed = false;
  let initial: 'first' | 'last' = 'first', typed = '', typedAt = 0;
  function mount(menu: HTMLDivElement) {
    if ('sidebar' in anchor) return;
    const cleanup = trackFloating(menu, () => 'parent' in anchor ? anchor.parent : 'at' in anchor ? anchor.at : wrapper!,
      'parent' in anchor ? 'side' : 'trigger' in anchor ? anchor.align ?? 'start' : 'start');
    if (!('trigger' in anchor)) {
      menu.showPopover();
      // A keyboard user can move back before the browser dispatches its queued toggle event.
      focus();
    }
    return cleanup;
  }
  /** Moves focus into the menu: onto what is chosen in it, else its first item. */
  export function focus() {
    const all = items();
    land(all.find(button => button.matches('[aria-checked="true"], [data-selected="true"]')) ?? all[0]);
  }
  function land(item: HTMLElement | undefined) {
    if (!item) return;
    item.focus({ preventScroll: true });
    reveal(item);
  }
  /** Leaves the menu this one opened from as well. */
  function leave() { if ('parent' in anchor) anchor.onleave?.(); }
  function role(command: Command) {
    return command.checked === undefined ? 'menuitem' : command.toggles ? 'menuitemcheckbox' : 'menuitemradio';
  }
  function run(command: Command) {
    if (command.disabled) return;
    close(true); leave();
    command.run();
  }
  function hover(event: PointerEvent) {
    if ((event.movementX || event.movementY) && event.pointerType !== 'touch') (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  }
  function focusItem(last = false) { const all = items(); land(last ? all.at(-1) : all[0]); }
  function close(restore: boolean) {
    if (closed) return;
    closed = true; expanded = false;
    popup.hidePopover();
    if (restore && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    onclose?.();
  }
  function openFromKey(event: KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) || event.target instanceof HTMLButtonElement && event.target.disabled) return;
    event.preventDefault();
    initial = event.key === 'ArrowUp' ? 'last' : 'first';
    popup.showPopover();
    focusItem(initial === 'last');
  }
  function keydown(event: KeyboardEvent) {
    if ((event.target as Element).closest('[role="menu"], [role="dialog"]') !== event.currentTarget) return;
    if ('parent' in anchor && event.key === 'ArrowLeft') {
      event.preventDefault(); event.stopPropagation(); close(true); return;
    }
    const all = items(), current = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = rove(event.key, current, all.length);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === 'Tab') { event.stopPropagation(); close(true); leave(); }
    else if (next !== undefined) { event.preventDefault(); all[next]!.focus(); }
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      typed = (now - typedAt < 700 ? typed : '') + event.key.toLocaleLowerCase(); typedAt = now;
      const matches = (prefix: string) => [...all.slice(current + 1), ...all.slice(0, current + 1)].find(item =>
        item.textContent?.trim().toLocaleLowerCase().startsWith(prefix));
      const target = matches(typed) ?? matches(event.key.toLocaleLowerCase());
      if (target) { event.preventDefault(); target.focus(); }
    }
  }
</script>

{#snippet content(item: MenuItem)}
  {@const choice = 'checked' in item && item.checked !== undefined || 'selected' in item && item.selected !== undefined}
  {#if choice}<Icon name="check" />{:else if item.icon}<Icon name={item.icon} />{/if}
  <span class="c-action__label">{item.label}</span>
  {#if item.detail}<small class="c-action__detail">{item.detail}</small>{/if}
  {#if 'count' in item && item.count !== undefined}
    <small class="c-action__detail c-action__count" aria-hidden="true">{item.count}</small>
  {/if}
  {#if choice && item.icon}<span class="choice-icon"><Icon name={item.icon} /></span>{/if}
{/snippet}

{#if 'trigger' in anchor}
  <!-- The wrapper forwards menu-opening keys from its native button. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="popover-anchor" bind:this={wrapper} onkeydown={openFromKey}>{@render anchor.trigger(id, expanded)}</div>
{/if}
<div {id} class={'sidebar' in anchor ? 'sidebar' : 'c-popover'} popover="auto" bind:this={popup} {@attach mount}
  onbeforetoggle={event => {
    if (event.newState === 'open') {
      opener = 'parent' in anchor ? anchor.parent : wrapper?.querySelector('button') ?? document.activeElement;
      closed = false; expanded = true; typed = '';
    }
    // A fast close can coalesce away the opening toggle event. Its opening key must not carry into the next click.
    else initial = 'first';
  }}
  ontoggle={event => {
    // A menu removed while open still receives its native toggle events.
    if (event.currentTarget !== popup || !popup.isConnected) return;
    if (event.newState === 'closed') close(false);
    else {
      // Chromium can focus the popover itself; a menu opens on its first or last item.
      if (popup.matches(':popover-open') && (document.activeElement === popup || !popup.contains(document.activeElement))) focusItem(initial === 'last');
      initial = 'first';
    }
  }}>
  <div role="menu" tabindex="-1" aria-label={label} onkeydown={keydown} oncontextmenu={event => event.preventDefault()}>
    {#each shown as group, g (g)}
      <div class="c-options" role="group" aria-label={group.label}>
        {#if group.label}<span class="c-options__label">{group.label}</span>{/if}
        {#each group.items as item, i (i)}
          {#if 'panel' in item}
            <button class="c-action" type="button" role="menuitem" tabindex="-1" title={item.description} aria-haspopup="dialog"
              aria-expanded={flyout?.item.panel === item.panel} aria-disabled={item.disabled || undefined}
              onpointermove={hover} {@attach mark(item.mark)}
              onclick={event => {
                if (!item.disabled) flyout = flyout?.row === event.currentTarget ? undefined : { item, row: event.currentTarget };
              }}
              onkeydown={event => {
                if (event.key !== 'ArrowRight' || item.disabled) return;
                event.preventDefault();
                flyout = { item, row: event.currentTarget };
              }}>
              {@render content(item)}<span class="c-action__chevron"><Icon name="chevron" /></span>
            </button>
          {:else if 'groups' in item}
            <SubmenuRow label={item.label} groups={item.groups} data-selected={item.selected} disabled={item.disabled} title={item.description} role="menuitem" tabindex={-1}
              onpointermove={hover} onleave={() => { close(true); leave(); }} {@attach mark(item.mark)}>{@render content(item)}</SubmenuRow>
          {:else}
            <button class="c-action" type="button" role={role(item)} aria-checked={item.checked} tabindex="-1"
              title={item.description} aria-disabled={item.disabled || undefined} data-muted={item.muted || undefined} aria-keyshortcuts={item.keys?.aria} aria-haspopup={item.popup}
              aria-busy={item.busy || undefined} onpointermove={hover} onclick={() => run(item)} {@attach mark(item.mark)}>
              {@render content(item)}{#if item.keys}<small class="c-action__detail" aria-hidden="true">{item.keys.shown}</small>{/if}
            </button>
          {/if}
        {/each}
      </div>
    {/each}
  </div>
  <!-- The browser nests the popovers, while the menu owns only menu items. -->
  {#if flyout}
    {#key flyout}
      <Flyout row={flyout.row} label={flyout.item.label} width={flyout.item.width} onclose={() => { flyout = undefined; }}>
        {@render flyout.item.panel()}
      </Flyout>
    {/key}
  {/if}
</div>

<style>
  .choice-icon { display: inline-flex; flex: none; margin-inline-start: auto; }
  .choice-icon :global(svg) { width: var(--option-icon-size); height: var(--option-icon-size); }

  .sidebar {
    position: fixed; inset: calc(var(--safe-top) + var(--workspace-header-height)) auto 0 0; margin: 0; border: 0;
    inline-size: calc(15rem + var(--safe-left)); max-inline-size: calc(100vw - var(--spacing-touch-h)); block-size: auto;
    padding: var(--spacing-sm) var(--spacing-xs) calc(var(--spacing-sm) + var(--safe-bottom)) calc(var(--spacing-xs) + var(--safe-left));
    overflow: auto; overscroll-behavior: contain; background: var(--color-chrome); color: var(--color-on-primary); box-shadow: var(--shadow-overlay);
  }
  .sidebar:not(:popover-open) { pointer-events: none; }
  .sidebar > [role="menu"] { display: flex; flex-direction: column; min-block-size: 100%; }
  .sidebar > [role="menu"] > .c-options { gap: var(--spacing-xs); padding: 0; }
  .sidebar > [role="menu"] > .c-options + .c-options {
    margin-block-start: var(--spacing-sm); padding-block-start: var(--spacing-sm); border-color: color-mix(in oklch, var(--color-on-primary) 20%, transparent); }
  .sidebar > [role="menu"] > .c-options:last-child { margin-block-start: auto; }
  /* Only its own rows: a menu that one opens beside it looks as any other. */
  .sidebar > [role="menu"] > .c-options > :global(.c-action) {
    --color-text-2: currentColor; --color-text-3: color-mix(in oklch, var(--color-on-primary) 80%, var(--color-primary));
    --color-row-hover: color-mix(in oklch, var(--color-on-primary) 14%, transparent);
    gap: var(--spacing-md); min-block-size: var(--spacing-touch-h); padding-inline: var(--header-inset); font-weight: 500; outline-color: currentColor;
  }
  .sidebar > [role="menu"] > .c-options > :global(.c-action > svg) { inline-size: 20px; block-size: 20px; }
  /* It widens from the page's edge. */
  :global(:root[data-motion="full"]) .sidebar {
    clip-path: inset(0 100% 0 0);
    transition: clip-path 180ms cubic-bezier(0.16, 1, 0.3, 1), display 180ms allow-discrete, overlay 180ms allow-discrete;
  }
  :global(:root[data-motion="full"]) .sidebar:popover-open {
    clip-path: inset(0 -16px 0 0);
    @starting-style { clip-path: inset(0 100% 0 0); }
  }
  /* Touch screens set larger type. */
  @media (max-width: 767px), (any-pointer: coarse) { .sidebar { inline-size: calc(17rem + var(--safe-left)); } }
</style>
