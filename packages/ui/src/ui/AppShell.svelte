<script lang="ts">
  import type { Snippet } from 'svelte';
  import LoadingBar from './LoadingBar.svelte';

  let { header, navigation, dock, children, busy = false }: {
    header?: Snippet | undefined;
    navigation?: Snippet | undefined;
    /** What lies docked over the workspace: one element of class `app-dock`, and `right` or `bottom` for where. */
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
  {#if navigation}<nav class="rail" aria-label="Views">{@render navigation()}</nav>{/if}
  <main id={contentId} tabindex="-1" aria-label={header ? 'Workspace' : 'Welcome'} aria-busy={busy}>
    {@render children()}
    <LoadingBar {busy} label="Loading case" />
  </main>
  {@render dock?.()}
</div>

<style>
  /* Only the frame owns the viewport. Content and navigation scroll independently. The last column is as wide as what is docked
     at the side, from top to foot: the header, and a phone's rail, end beside it, and the workspace runs on beneath it, so a view
     keeps its size. What is docked at the foot lies over the workspace's. */
  .app-shell {
    display: grid; grid-template-columns: 68px minmax(0, 1fr) auto; grid-template-rows: auto minmax(0, 1fr);
    block-size: 100vh; block-size: 100dvh; min-inline-size: 0; overflow: hidden;
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
  }
  .app-shell--welcome { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  .rail { grid-row: 2; grid-column: 1; }
  main { grid-row: 2; grid-column: 2 / -1; }
  .app-shell--welcome > main { grid-row: 1; grid-column: 1; }
  .app-shell > :global(.app-dock) { position: relative; z-index: 2; min-inline-size: 0; min-block-size: 0; }
  .app-shell > :global(.app-dock.right) { grid-row: 1 / -1; grid-column: -2; z-index: 3; }
  .app-shell > :global(.app-dock.bottom) { grid-row: 2; grid-column: 2 / -1; align-self: end; }
  .app-header {
    position: relative;
    grid-row: 1; grid-column: 1 / -2; display: grid; grid-template-columns: minmax(0, 1fr) auto;
    align-items: center; gap: var(--spacing-sm) var(--spacing-lg); min-inline-size: 0;
    padding: var(--spacing-xs) var(--spacing-lg); border-bottom: 1px solid var(--color-border);
    background: var(--color-surface-1); z-index: 3;
  }
  .app-header :global(.identity) { display: flex; align-items: center; min-inline-size: 0; }
  .app-header :global(.case-button) { display: inline-flex; min-inline-size: 0; align-items: center; gap: var(--spacing-xs); min-block-size: var(--spacing-touch-h); padding: 0; font-size: 1rem; font-weight: 600; }
  .app-header :global(.case-button span) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .app-header :global(.case-button img), .app-header :global(.case-button svg) { flex: none; }
  :global(:root[data-theme="dark"]) .app-header :global(.case-button img) { filter: brightness(0) invert(0.92); }
  .app-header:has(:global(.header-table)) { grid-template-columns: fit-content(35%) minmax(0, 1fr); }
  .app-header :global(.header-table) { display: flex; align-items: center; justify-content: flex-end; gap: 12px; min-width: 0; }
  .app-header :global(.header-search) { min-inline-size: 0; width: min(24rem, 45vw); }
  .app-header :global(.header-projection) { display: flex; align-items: center; }
  /* A select in the header reads without a frame, as the results' quantity does. */
  .app-header :global(:where(.c-select)) { border-color: transparent; background-color: transparent; color: var(--color-text-2); font: var(--type-label); }
  .rail :global(.mobile-action-label) { display: none; }
  .rail {
    display: flex; flex-direction: column; gap: var(--spacing-xs); min-block-size: 0; overflow: auto;
    overscroll-behavior: contain; padding: var(--spacing-sm) var(--spacing-xs);
    border-inline-end: 1px solid var(--color-border); background: var(--color-surface-2);
  }
  .rail :global(button) {
    display: flex; flex: none; flex-direction: column; align-items: center; justify-content: center;
    gap: var(--spacing-2xs); min-block-size: 56px; padding: var(--spacing-sm) var(--spacing-2xs);
    border: 1px solid transparent; color: var(--color-text-2);
  }
  .rail :global(svg) { inline-size: 20px; block-size: 20px; }
  .rail :global(span) { max-inline-size: 100%; overflow-wrap: anywhere; font: var(--type-caption); font-weight: 500; }
  .rail :global(.export-trigger) { margin-block-start: auto; }
  .rail :global(.export-trigger), .rail :global(.preferences-trigger) { min-block-size: var(--spacing-touch-h); }
  .rail :global([aria-current="page"]) {
    background: var(--color-selected); color: var(--color-primary-text);
    border-color: var(--color-selection-border);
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
    .app-shell:not(.app-shell--welcome) { grid-template-columns: minmax(0, 1fr) auto; grid-template-rows: auto minmax(0, 1fr) auto; padding: 0; }
    /* The header owns top/side insets; the bottom rail's controls sit directly against the viewport edge. */
    .app-header { grid-template-columns: minmax(0, 1fr) auto;
      padding: calc(var(--spacing-xs) + var(--safe-top)) calc(var(--spacing-sm) + var(--safe-right))
        var(--spacing-xs) calc(var(--spacing-sm) + var(--safe-left)); gap: var(--spacing-xs); }
    .app-header :global(.case-button) { font-size: 0.875rem; }
    .app-header :global(.header-search) { grid-column: 2; width: 44px; flex: none; }
    .app-header :global(.header-table) { gap: 4px; }
    .rail :global(.mobile-action-label) { display: block; }
    .rail :global(span) { font-size: 0.75rem; line-height: 1.4; white-space: nowrap; }
    .rail {
      grid-row: 3; flex-direction: row; border-inline-end: 0; border-top: 1px solid var(--color-border);
      padding: var(--spacing-2xs) calc(var(--spacing-xs) + var(--safe-right))
        var(--spacing-2xs) calc(var(--spacing-xs) + var(--safe-left));
    }
    .rail :global(button) { flex: 1 0 auto; min-inline-size: var(--spacing-touch-h); min-block-size: 56px; padding: var(--spacing-xs) 0; }
    .rail :global(.export-trigger), .rail :global(.preferences-trigger) { margin-block-start: 0; min-block-size: 56px; }
    main { grid-column: 1 / -1; }
    .app-shell:not(.app-shell--welcome) > main { padding-inline: var(--safe-left) var(--safe-right); }
    .app-shell > :global(.app-dock.bottom) { grid-column: 1 / -1; }
    /* Without the frame's insets, the side dock keeps its own, as the header does. */
    .app-shell > :global(.app-dock.right) { padding: var(--safe-top) var(--safe-right) 0 0; background: var(--color-surface-1); }
  }
  @media (min-width: 768px) and (max-height: 480px) {
    .rail :global(button) { min-block-size: var(--spacing-touch-h); padding-block: var(--spacing-2xs); }
    .rail :global(svg) { inline-size: 16px; block-size: 16px; }
    .rail :global(span) { font-size: 0.75rem; }
  }
  @media (forced-colors: active) {
    .rail :global([aria-current="page"]) { border-color: Highlight; }
  }
</style>
