<script lang="ts">
  import type { Snippet } from 'svelte';
  import LoadingBar from './LoadingBar.svelte';

  let { header, dock, children, busy = false }: {
    header?: Snippet | undefined;
    /** One app-dock element on the right or bottom edge, and the app-dock-open button that opens it while it is closed. */
    dock?: Snippet | undefined;
    children: Snippet;
    busy?: boolean;
  } = $props();
  const contentId = $props.id();
</script>

<svelte:document onclickcapture={event => {
  // Safari does not focus tapped buttons. Give overlays their actual invoking control.
  const trigger = event.target instanceof Element
    ? event.target.closest<HTMLButtonElement>('button[aria-haspopup], button[popovertarget]') : null;
  if (trigger && !trigger.disabled) trigger.focus({ preventScroll: true });
}} />

<div class={['app-shell', { 'app-shell--welcome': !header }]}>
  <a class="skip-link" href={`#${contentId}`}>Skip to workspace</a>
  {#if header}<header class="app-header">{@render header()}</header>{/if}
  <main id={contentId} tabindex="-1" aria-label={header ? 'Workspace' : 'Welcome'} aria-busy={busy}>
    {@render children()}
    <LoadingBar {busy} label="Loading case" />
  </main>
  {@render dock?.()}
</div>

<style>
  /* Measure the full workspace so dock limits stay stable during resize. The view reserves the dock's measured size. */
  .app-shell {
    /* The case button and its vertical insets share a row with the dock tabs. */
    --workspace-header-height: calc(var(--spacing-touch-h) + 2 * var(--spacing-xs));
    /* The case's name stands over the icons of the side bar it pops out. */
    --header-inset: calc(var(--spacing-md) - 1px);
    display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: auto minmax(0, 1fr);
    block-size: 100vh; block-size: 100dvh; min-inline-size: 0; overflow: hidden;
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
  }
  /* The chrome reaches every edge of the screen, under the insets too. */
  .app-shell:not(.app-shell--welcome) {
    background: linear-gradient(var(--color-chrome) 0 0) top / 100% calc(var(--safe-top) + var(--workspace-header-height)) no-repeat; }
  main { grid-row: 2; grid-column: 1 / -1; }
  .app-shell > :global(.app-dock) { position: relative; z-index: 2; min-inline-size: 0; min-block-size: 0; }
  .app-shell > :global(.app-dock.right) { grid-row: 1 / -1; grid-column: -2; z-index: 3; }
  .app-shell > :global(.app-dock.bottom) { grid-row: 2; grid-column: 1 / -1; align-self: end; }
  /* Where the options of a dock on the right are, so they stay put as it opens. */
  .app-shell > :global(.app-dock-open) { grid-row: 1; grid-column: -2; place-self: center end; margin-inline-end: var(--spacing-xs); z-index: 2; }
  .app-header {
    position: relative;
    grid-row: 1; grid-column: 1 / -2; display: flex; align-items: center; min-inline-size: 0;
    min-block-size: var(--workspace-header-height); padding-inline: var(--header-inset) var(--spacing-md);
    background: var(--color-chrome); z-index: 3;
  }
  /* Isolated, so nothing in a view rises over what is docked above it. */
  main { position: relative; isolation: isolate; display: flex; flex-direction: column; min-inline-size: 0; min-block-size: 0; overflow: hidden; }
  .skip-link {
    position: fixed; inset-block-start: var(--spacing-sm); inset-inline-start: var(--spacing-sm); z-index: 10;
    padding: var(--spacing-md); background: var(--color-surface-1); color: var(--color-text-1);
    transform: translateY(calc(-100% - var(--spacing-lg)));
  }
  .skip-link:focus { transform: none; }
  @media (max-width: 767px) {
    /* The header owns top/side insets. */
    .app-shell:not(.app-shell--welcome) { padding: 0 0 var(--safe-bottom); }
    .app-header {
      padding: calc(var(--spacing-xs) + var(--safe-top)) calc(var(--spacing-sm) + var(--safe-right))
        var(--spacing-xs) calc(var(--header-inset) + var(--safe-left)); }
    .app-shell:not(.app-shell--welcome) > main { padding-inline: var(--safe-left) var(--safe-right); }
    /* Without the frame's insets, the side dock keeps its own, as the header does. */
    .app-shell > :global(.app-dock.right) { padding: var(--safe-top) var(--safe-right) 0 0; background: var(--color-chrome); }
    .app-shell > :global(.app-dock-open) { margin: var(--safe-top) calc(var(--spacing-xs) + var(--safe-right)) 0 0; }
  }
</style>
