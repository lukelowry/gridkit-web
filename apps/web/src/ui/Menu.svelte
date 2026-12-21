<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { Command, MenuGroups, MenuItem } from 'workspace';
  import { trackFloating } from './floating.js';
  import Icon from './Icon.svelte';
  import IconButton from './IconButton.svelte';
  import Flyout from './Flyout.svelte';
  import SubmenuRow from './SubmenuRow.svelte';
  import { tutorial } from './tutorial.js';
  /** Where a menu opens. */
  type Anchor =
    /** Under the trigger it renders. */
    | { trigger: Snippet<[string, boolean]>; align?: 'start' | 'end' }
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
  const items = () => [...popup.querySelectorAll<HTMLButtonElement>(
    ':scope > .c-options > button[role^="menuitem"], :scope > .c-options > .menu-actions button',
  )];
  let wrapper = $state<HTMLDivElement>();
  let popup: HTMLDivElement;
  let expanded = $state(false), opener: Element | null = null, closed = false;
  let initial: 'first' | 'last' = 'first', typed = '', typedAt = 0;
  function mount(menu: HTMLDivElement) {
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
    const choices = all.filter(button => !button.matches('.menu-actions [role="menuitemcheckbox"]'));
    const item = choices.find(button => button.matches('[aria-checked="true"], [data-selected="true"]')) ?? choices[0] ?? all[0];
    item?.focus({ preventScroll: true });
    // Floating menus acquire their height after opening. Reveal the checked row inside the menu only.
    queueMicrotask(() => {
      if (item && document.activeElement === item && popup.scrollHeight > popup.clientHeight)
        item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  }
  /** Leaves the menu this one opened from as well. */
  function leave() { if ('parent' in anchor) anchor.onleave?.(); }
  function role(command: Command) {
    return command.checked === undefined ? 'menuitem' : command.toggles ? 'menuitemcheckbox' : 'menuitemradio';
  }
  function run(command: Command) {
    if (command.disabled) return;
    if (!command.keepOpen) { close(true); leave(); }
    command.run();
  }
  function hover(event: PointerEvent) {
    if ((event.movementX || event.movementY) && event.pointerType !== 'touch') (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  }
  function focusItem(last = false) { const all = items(); (last ? all.at(-1) : all[0])?.focus({ preventScroll: true }); }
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
    if ((event.target as Element).closest('[role="menu"], [role="dialog"]') !== popup) return;
    if ('parent' in anchor && event.key === 'ArrowLeft') {
      event.preventDefault(); event.stopPropagation(); close(true); return;
    }
    const all = items(), current = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = ({ ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: all.length - 1 } as Record<string, number>)[event.key];
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === 'Tab') { event.stopPropagation(); close(true); leave(); }
    else if (next !== undefined) { event.preventDefault(); all[(next + all.length) % all.length]?.focus(); }
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      typed = (now - typedAt < 700 ? typed : '') + event.key.toLocaleLowerCase(); typedAt = now;
      const matches = (prefix: string) => [...all.slice(current + 1), ...all.slice(0, current + 1)].find(item =>
        (item.labels?.[0]?.textContent ?? item.textContent)?.trim().toLocaleLowerCase().startsWith(prefix));
      const target = matches(typed) ?? matches(event.key.toLocaleLowerCase());
      if (target) { event.preventDefault(); target.focus(); }
    }
  }
</script>

{#snippet content(item: MenuItem)}
  {@const choice = 'checked' in item && item.checked !== undefined || 'selected' in item && item.selected !== undefined}
  {#if choice}<Icon name={'checked' in item && item.checked === 'mixed' ? 'remove' : 'check'} />{:else if item.icon}<Icon name={item.icon} />{/if}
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
<div {id} class="c-popover" popover="auto" role="menu" tabindex="-1" aria-label={label}
  bind:this={popup} {@attach mount} onkeydown={keydown}
  oncontextmenu={event => event.preventDefault()}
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
  {#each shown as group, g (g)}
    <div class="c-options" role="group" aria-label={group.label}>
      {#if group.label}<span class="c-options__label">{group.label}</span>{/if}
      {#each group.items as item, i (i)}
        {#if 'actions' in item}
          {@const first = [id, g, i].join('-')}
          <div class="c-action menu-actions" role="presentation" {@attach tutorial(item.tutorial)}>
            <label class="c-action__label" for={first} title={item.description}>{item.label}</label>
            {#if item.detail}<small class="c-action__detail">{item.detail}</small>{/if}
            <div class="c-toolbar__group">
              {#each item.actions as action, index (item.actions.length - index)}
                <IconButton id={index === 0 ? first : undefined} label={action.label} icon={action.icon}
                  title={action.description ?? action.label} tabindex={-1} aria-disabled={action.disabled || undefined}
                  role={role(action)} aria-checked={action.checked} onpointermove={hover} onclick={() => run(action)} />
              {/each}
            </div>
          </div>
        {:else if 'panel' in item}
          <Flyout label={item.label} width={item.width} panel={item.panel} disabled={item.disabled} title={item.description}
            role="menuitem" tabindex={-1} onpointermove={hover} {@attach tutorial(item.tutorial)}>{@render content(item)}</Flyout>
        {:else if 'groups' in item}
          <SubmenuRow label={item.label} groups={item.groups} data-selected={item.selected} disabled={item.disabled} title={item.description} role="menuitem" tabindex={-1}
            onpointermove={hover} onleave={() => { close(true); leave(); }} {@attach tutorial(item.tutorial)}>{@render content(item)}</SubmenuRow>
        {:else}
          <button class="c-action" type="button" role={role(item)} aria-checked={item.checked} tabindex="-1"
            title={item.description} aria-disabled={item.disabled || undefined} data-muted={item.muted || undefined} aria-keyshortcuts={item.keys?.aria} aria-haspopup={item.popup}
            aria-busy={item.busy || undefined} onpointermove={hover} onclick={() => run(item)} {@attach tutorial(item.tutorial)}>
            {@render content(item)}{#if item.keys}<small class="c-action__detail" aria-hidden="true">{item.keys.shown}</small>{/if}
          </button>
        {/if}
      {/each}
    </div>
  {/each}
</div>

<style>
  .menu-actions { padding-block: 0; padding-inline-end: 0; gap: var(--spacing-xs); }
  .menu-actions label { cursor: pointer; }
  .menu-actions .c-toolbar__group { justify-content: end; min-width: calc(2 * var(--control-height) + var(--spacing-2xs)); }
  .choice-icon { display: inline-flex; flex: none; margin-inline-start: auto; }
  .choice-icon :global(svg) { width: var(--option-icon-size); height: var(--option-icon-size); }
</style>
