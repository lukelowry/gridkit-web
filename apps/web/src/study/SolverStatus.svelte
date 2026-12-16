<script lang="ts">
  import type { RunSession } from 'workspace';
  import Icon from '../ui/Icon.svelte';

  let { execution }: { execution: RunSession['executions'][number] } = $props();
  const status = $derived(execution.status);
  const elapsed = $derived(execution.elapsed);
</script>

<span class={['solver-status', { failed: execution.error }]} title={execution.error || undefined}>
  {#if execution.error}
    <Icon name="warning" />Failed
  {:else if status.state === 'cancelled'}
    Cancelled
  {:else if elapsed !== undefined}
    <Icon name="check" />Completed in {elapsed < 1000 ? Math.round(elapsed) + ' ms' : (elapsed / 1000).toFixed(2) + ' s'}
  {:else if status.state === 'preparing'}
    Preparing…
  {:else}
    Running{#if status.progress?.rows} {status.progress.range[1].toFixed(2)} s{/if}
  {/if}
</span>

<style>
  .solver-status { display: inline-flex; gap: var(--spacing-xs); align-items: center; font: var(--type-caption);
    font-variant-numeric: tabular-nums; color: var(--color-text-2); }
  .solver-status :global(svg) { color: var(--color-success); flex: none; }
  .failed, .failed :global(svg) { color: var(--color-error); }
</style>
