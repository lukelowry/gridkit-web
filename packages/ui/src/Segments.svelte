<script lang="ts">
  /** A mark for each of `count` things: the first `filled` are done, and the one at `current` is under way. */
  let { count, filled, current }: { count: number; filled: number; current?: number | undefined } = $props();
</script>

<span class="segments" aria-hidden="true">
  {#each { length: count }, index (index)}<i class:filled={index < filled} class:current={index === current}></i>{/each}
</span>

<style>
  .segments { display: flex; align-items: center; gap: var(--spacing-2xs); }
  i { width: 8px; height: 3px; border-radius: 2px; background: var(--color-control-border); }
  i.current { width: 16px; background: var(--color-text-1); }
  i.filled { background: var(--color-primary-text); }
  :global(:root[data-motion="full"]) i { transition: width 200ms cubic-bezier(0.16, 1, 0.3, 1), background-color 200ms; }
  @media (forced-colors: active) {
    i { background: GrayText; }
    i:is(.current, .filled) { background: Highlight; }
  }
</style>
