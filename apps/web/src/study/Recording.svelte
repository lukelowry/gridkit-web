<script lang="ts">
  import { getSession } from '../context.js';
  import Icon from '../ui/Icon.svelte';
  import SolverFields from './SolverFields.svelte';

  const session = getSession();
  const estimate = $derived(session.recording);
  const megabytes = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
</script>

<output aria-label="Estimated memory needed">
  {#if estimate.bytes !== null}Est. Memory Needed ≈ {megabytes.format(estimate.bytes / 1_000_000)} MB{/if}
</output>
<SolverFields group="Results" />
{#if estimate.issue}<p role="alert">{estimate.issue}</p>{/if}
{#each session.monitors as { scope, signals } (scope)}
  <details class="c-details">
    <summary>
      <Icon name="chevron" />
      <span class="scope">{scope}</span>
      <span class="count">{signals.filter(signal => signal.checked).length} / {signals.length}</span>
    </summary>
    <div class="signals">
      {#each signals as signal (signal.name)}
        <button type="button" class="c-action" aria-pressed={signal.checked} title={signal.description}
          disabled={!signal.toggle} onclick={signal.toggle}>
          <Icon name={signal.checked === 'mixed' ? 'remove' : signal.checked ? 'check' : 'add'} />
          <span class="c-action__label">{signal.name}</span>
          {#if signal.checked === 'mixed'}<small>Partial</small>{/if}
          {#if signal.unit}<small class="c-action__detail">{signal.unit}</small>{/if}
        </button>
      {/each}
    </div>
  </details>
{/each}

<style>
  output { display: flex; align-items: center; min-height: var(--control-height); }
  output, .count, small { color: var(--color-text-2); font: var(--type-compact); font-variant-numeric: tabular-nums; }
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
