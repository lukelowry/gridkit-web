<script lang="ts">
  import type { Snippet } from 'svelte';
  import Menu from './Menu.svelte';
  import type { MenuGroups, MenuItem } from './menu.js';
  import { trackFloating } from './floating.js';
  import Icon from './Icon.svelte';
  let { label, at, groups, onclose, onleave, trigger, parent, align = 'start' }: {
    label: string; at?: { readonly x: number; readonly y: number };
    /** The row of a panel the menu opens beside, which ArrowLeft returns to. */
    parent?: HTMLButtonElement;
    groups: MenuGroups; onclose?: () => void;
    /** Leaves the menu this one opened from as well: once a command runs, or Tab leaves. */
    onleave?: () => void;
    trigger?: Snippet<[string, boolean]>; align?: 'start' | 'end';
  } = $props();
  const id = $props.id();
  const shown = $derived(groups.filter(group => group.length));
  const items = () => [...popup.querySelectorAll<HTMLButtonElement>(':scope > [role="group"] > button[role^="menuitem"]')];
  let anchor = $state<HTMLDivElement>();
  let popup: HTMLDivElement;
  let expanded = $state(false), opener: Element | null = null, closed = false;
  let initial: 'first' | 'last' = 'first', typed = '', typedAt = 0;
  /** The menu within this one that is open: where its row is among those shown, so it shows what that row offers now. */
  let nested = $state.raw<{ readonly group: number; readonly index: number; readonly row: HTMLButtonElement } | null>(null);
  const submenu = $derived.by(() => {
    const item = nested && shown[nested.group]?.[nested.index];
    return item && 'groups' in item ? item : null;
  });
  function mount(menu: HTMLDivElement) {
    const cleanup = trackFloating(menu, () => parent ?? at ?? anchor!, parent ? 'side' : align);
    if (at || parent) {
      menu.showPopover();
      // A keyboard user can move back before the browser dispatches its queued toggle event. A choice opens on what is chosen.
      (menu.querySelector<HTMLButtonElement>(':scope > [role="group"] > [aria-checked="true"]')
        ?? menu.querySelector<HTMLButtonElement>(':scope > [role="group"] > button'))?.focus({ preventScroll: true });
    }
    return cleanup;
  }
  function activate(item: MenuItem, group: number, index: number, row: HTMLButtonElement) {
    if (item.disabled) return;
    if ('groups' in item) { nested = nested?.row === row ? null : { group, index, row }; return; }
    close(true); onleave?.(); item.run();
  }
  function focusItem(last = false) { const all = items(); (last ? all.at(-1) : all[0])?.focus({ preventScroll: true }); }
  function close(restore: boolean) {
    if (closed) return;
    closed = true; expanded = false; nested = null;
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
    if ((event.target as Element).closest('[role="menu"]') !== popup) return;
    if (parent && event.key === 'ArrowLeft') {
      event.preventDefault(); event.stopPropagation(); close(true); return;
    }
    const all = items(), current = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = ({ ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: all.length - 1 } as Record<string, number>)[event.key];
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === 'Tab') { event.stopPropagation(); close(true); onleave?.(); }
    else if (next !== undefined) { event.preventDefault(); all[(next + all.length) % all.length]?.focus(); }
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      typed = (now - typedAt < 700 ? typed : '') + event.key.toLocaleLowerCase(); typedAt = now;
      const matches = (prefix: string) => [...all.slice(current + 1), ...all.slice(0, current + 1)].find(item => item.textContent?.trim().toLocaleLowerCase().startsWith(prefix));
      const target = matches(typed) ?? matches(event.key.toLocaleLowerCase());
      if (target) { event.preventDefault(); target.focus(); }
    }
  }
</script>

{#if trigger}
  <!-- The wrapper forwards menu-opening keys from its native button. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="popover-anchor" bind:this={anchor} onkeydown={openFromKey}>{@render trigger(id, expanded)}</div>
{/if}
<div {id} class="c-popover" popover="auto" role="menu" tabindex="-1" aria-label={label}
  bind:this={popup} {@attach mount} onkeydown={keydown}
  oncontextmenu={event => event.preventDefault()}
  onbeforetoggle={event => {
    if (event.newState === 'open') { opener = parent ?? anchor?.querySelector('button') ?? document.activeElement; closed = false; expanded = true; typed = ''; }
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
    <div class="c-options" role="group">
      {#each group as item, i (i)}
        {@const command = 'run' in item ? item : null}
        <button class="c-action" type="button" role={command?.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={command?.checked} tabindex="-1"
          aria-disabled={item.disabled || undefined} aria-keyshortcuts={command?.keys?.aria} aria-busy={item.busy || undefined}
          aria-haspopup={command ? command.popup : 'menu'} aria-expanded={command ? undefined : submenu === item}
          onpointermove={event => { if ((event.movementX || event.movementY) && event.pointerType !== 'touch') event.currentTarget.focus({ preventScroll: true }); }}
          onkeydown={event => { if (!command && event.key === 'ArrowRight' && !item.disabled) { event.preventDefault(); nested = { group: g, index: i, row: event.currentTarget }; } }}
          onclick={event => activate(item, g, i, event.currentTarget)}>
          {#if item.icon}<Icon name={item.icon} />{:else if command?.checked !== undefined}<Icon name="check" />{/if}<span class="c-action__label">{item.label}</span>{#if item.detail}<small class="c-action__detail">{item.detail}</small>{/if}{#if command?.keys}<small class="c-action__detail" aria-hidden="true">{command.keys.shown}</small>{/if}{#if !command}<span class="c-action__chevron"><Icon name="chevron" /></span>{/if}
        </button>
      {/each}
    </div>
  {/each}
  {#if nested && submenu}
    <!-- Within this menu's popup, the browser keeps this menu open while the one within it is. -->
    {#key nested}
      <Menu label={submenu.label} groups={submenu.groups} parent={nested.row} onclose={() => { nested = null; }}
        onleave={() => { close(true); onleave?.(); }} />
    {/key}
  {/if}
</div>
