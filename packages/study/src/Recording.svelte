<script lang="ts">
  import Icon from 'ui/Icon.svelte';
  import type { MonitorPlan } from './plan.svelte.js';

  /** The signals a run records, and what they cost. */
  let { plan }: { plan: MonitorPlan } = $props();
</script>

{#if plan.issue}<p role="alert">{plan.issue}</p>{/if}
{#each plan.groups as { scope, signals } (scope)}
  <details class="c-details">
    <summary>
      <Icon name="chevron" />
      <span class="scope">{scope}</span>
      <span class="count">{signals.filter(signal => signal.checked).length} / {signals.length}</span>
    </summary>
    <div class="signals">
      {#each signals as { name, unit, description, checked, toggle } (name)}
        <button type="button" class="c-action" aria-pressed={checked} title={description} disabled={!toggle} onclick={toggle}>
          <Icon name={checked === 'mixed' ? 'remove' : checked ? 'check' : 'add'} />
          <span class="c-action__label">{name}</span>
          {#if checked === 'mixed'}<small>Partial</small>{/if}
          {#if unit}<small class="c-action__detail">{unit}</small>{/if}
        </button>
      {/each}
    </div>
  </details>
{/each}

<style>
  .count, small { color: var(--color-text-2); font: var(--type-compact); font-variant-numeric: tabular-nums; }
  .count { white-space: nowrap; }
  details { border-top: 1px solid var(--color-divider); }
  details:last-child { border-bottom: 1px solid var(--color-divider); }
  summary { padding-block: var(--spacing-xs); }
  summary :global(svg), .count { flex: none; }
  .scope { flex: 1; min-width: 0; }
  .signals { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr)); gap: var(--spacing-xs); padding-block: var(--spacing-xs) var(--spacing-sm); }
  button[aria-pressed="true"], button[aria-pressed="mixed"] { background: var(--color-selected); }
  p { margin: var(--spacing-xs) 0; color: var(--color-error); }
</style>
