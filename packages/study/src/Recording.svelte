<script lang="ts">
  import Icon from 'ui/Icon.svelte';
  import type { MonitorPlan } from './plan.svelte.js';

  /** The signals a run records, and what they cost. */
  let { plan }: { plan: MonitorPlan } = $props();
</script>

{#if plan.issue}<p class="c-error" role="alert">{plan.issue}</p>{/if}
{#each plan.groups as { scope, signals } (scope)}
  {@const recorded = signals.filter(signal => signal.checked).length}
  <details class="c-details">
    <summary>
      <Icon name="chevron" />
      <span class="scope">{scope}</span>
      <span class={['count', { some: recorded }]}>{recorded} / {signals.length}</span>
    </summary>
    <div class="signals">
      {#each signals as { name, unit, description, checked, mapped, toggle } (name)}
        <button type="button" class={['c-action', { mapped }]} aria-pressed={checked} title={mapped ? description + '\nMapped' : description}
          aria-disabled={mapped || undefined} disabled={!mapped && !toggle} onclick={toggle}>
          <Icon name={mapped ? 'mapping' : checked === 'mixed' ? 'remove' : checked ? 'check' : 'add'} />
          <span class="c-action__label">{name}</span>
          {#if checked === 'mixed'}<small>Partial</small>{/if}
          {#if unit}<small class="c-action__detail">{unit}</small>{/if}
        </button>
      {/each}
    </div>
  </details>
{/each}

<style>
  .count, small { color: var(--color-text-3); font: var(--type-compact); font-variant-numeric: tabular-nums; }
  .count { white-space: nowrap; }
  .some { color: var(--color-text-1); }
  summary :global(svg), .count { flex: none; }
  .scope { flex: 1; min-width: 0; }
  .signals { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr)); gap: var(--spacing-2xs); padding-block: var(--spacing-2xs) var(--spacing-sm); }
  /* Recorded for as long as it is mapped: it shows as chosen, not as unavailable. */
  .mapped { opacity: 1; }
  .c-error { margin-block: var(--spacing-xs); }
</style>
