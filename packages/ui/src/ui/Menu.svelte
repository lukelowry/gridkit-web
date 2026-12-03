<script lang="ts">
  import { onDestroy, type Snippet } from 'svelte';
  import Menu from './Menu.svelte';
  import type { MenuItem } from './menu.js';
  import { trackFloating } from './floating.js';
  import Icon from './Icon.svelte';
  let { label, at, groups, onclose, trigger, parent, submenuId, onenter, onaction, focusOnOpen = true, align = 'start' }: {
    submenuId?: string; onenter?: () => void; parent?: HTMLButtonElement; onaction?: () => void; focusOnOpen?: boolean;
    label: string; at?: { readonly x: number; readonly y: number };
    groups: readonly (readonly MenuItem[])[]; onclose?: () => void;
    trigger?: Snippet<[string, boolean]>; align?: 'start' | 'end';
  } = $props();
  const uid = $props.id();
  const id = $derived(submenuId ?? uid);
  const shown = $derived(groups.filter(group => group.length));
  const items = () => [...popup.querySelectorAll<HTMLButtonElement>(':scope > [role="group"] > button[role="menuitem"]')];
  let anchor = $state<HTMLDivElement>();
  let popup: HTMLDivElement;
  let expanded = $state(false), opener: Element | null = null, closed = false;
  let initial: 'first' | 'last' = 'first', typed = '', typedAt = 0;
  let child = $state.raw<{ item: MenuItem; anchor: HTMLButtonElement; focus: boolean } | null>(null);
  let timer: ReturnType<typeof setTimeout>;
  onDestroy(() => clearTimeout(timer));
  function branch(item: MenuItem, button: HTMLButtonElement, focus: boolean) {
    clearTimeout(timer);
    if (child?.item === item) {
      if (focus) document.getElementById(id + '-submenu')?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
      return;
    }
    if (item.children && !item.disabled) child = { item, anchor: button, focus };
    else child = null;
  }
  function hover(item: MenuItem, button: HTMLButtonElement, event: PointerEvent) {
    if (event.pointerType === 'touch') return;
    clearTimeout(timer);
    button.focus({ preventScroll: true });
    if (item !== child?.item) timer = setTimeout(() => branch(item, button, false), child ? 280 : 140);
  }
  function finish() { if (onaction) onaction(); else close(true); }
  function mount(menu: HTMLDivElement) {
    const cleanup = trackFloating(menu, () => parent ?? at ?? anchor!, parent ? 'side' : align);
    if (at || parent) {
      menu.showPopover();
      // A keyboard user can move back before the browser dispatches its queued toggle event.
      if (focusOnOpen) menu.querySelector<HTMLButtonElement>(':scope > [role="group"] > button')?.focus({ preventScroll: true });
    }
    return cleanup;
  }
  function focusItem(last = false) { const all = items(); (last ? all.at(-1) : all[0])?.focus({ preventScroll: true }); }
  function close(restore: boolean) {
    if (closed) return;
    closed = true; expanded = false; child = null; clearTimeout(timer);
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
    const button = (event.target as Element).closest<HTMLButtonElement>('[role="menuitem"]');
    const item = button && shown.flat()[items().indexOf(button)];
    if (event.key === 'ArrowRight' && item?.children && button) {
      event.preventDefault(); branch(item, button, true); return;
    }
    if (parent && event.key === 'ArrowLeft') {
      event.preventDefault(); event.stopPropagation(); close(true); return;
    }
    const all = items(), current = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = ({ ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: all.length - 1 } as Record<string, number>)[event.key];
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); }
    else if (event.key === 'Tab') { event.stopPropagation(); finish(); }
    else if (next !== undefined) { event.preventDefault(); child = null; clearTimeout(timer); all[(next + all.length) % all.length]?.focus(); }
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
  onpointerenter={() => { clearTimeout(timer); onenter?.(); }}
  onbeforetoggle={event => {
    if (event.newState === 'open') { opener = parent ?? anchor?.querySelector('button') ?? document.activeElement; closed = false; expanded = true; typed = ''; }
    // A fast close can coalesce away the opening toggle event. Its opening key must not carry into the next click.
    else initial = 'first';
  }}
  ontoggle={event => {
    // Closing a parent removes its children before their native toggle events are delivered.
    if (event.currentTarget !== popup || !popup.isConnected) return;
    if (event.newState === 'closed') close(false);
    else {
      // Chromium can focus the popover itself; a menu opens on its first or last item.
      if (focusOnOpen && popup.matches(':popover-open') && (document.activeElement === popup || !popup.contains(document.activeElement))) focusItem(initial === 'last');
      initial = 'first';
    }
  }}>
  {#each shown as group, index (index)}
    <div class="c-options" role="group">
      {#each group as item (item.label)}
        <button class="c-action" type="button" role="menuitem" tabindex="-1" aria-disabled={item.disabled || undefined} aria-keyshortcuts={item.keys?.aria}
          aria-haspopup={item.children ? 'menu' : item.popup} aria-expanded={item.children ? child?.item === item : undefined}
          aria-controls={child?.item === item ? id + '-submenu' : undefined}
          onpointermove={event => { if (event.movementX || event.movementY) hover(item, event.currentTarget, event); }} aria-busy={item.busy || undefined}
          onclick={event => { if (item.disabled) return; if (item.children) branch(item, event.currentTarget, true); else { finish(); item.run(); } }}>
          {#if item.icon}<Icon name={item.icon} />{/if}<span class="c-action__label">{item.label}</span>{#if item.detail}<small class="c-action__detail">{item.detail}</small>{/if}{#if item.children}<span class="menu-chevron"><Icon name="chevron" /></span>{/if}{#if item.keys}<small class="c-action__detail" aria-hidden="true">{item.keys.shown}</small>{/if}
        </button>
        {#if child?.item === item && item.children}
          <!-- Keep the child in the native popover ancestry; it paints in the top layer outside the scrolling panel. -->
          <Menu label={item.label} groups={[item.children]} parent={child.anchor} submenuId={id + '-submenu'} onenter={() => clearTimeout(timer)} focusOnOpen={child.focus}
            onclose={() => { child = null; }} onaction={finish} />
        {/if}
      {/each}
    </div>
  {/each}
</div>

<style>
  .menu-chevron { display: inline-flex; margin-inline-start: auto; transform: rotate(-90deg); }
</style>
