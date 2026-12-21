<script lang="ts">
  import type { Preferences } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import DockPanel from '../ui/DockPanel.svelte';
  import Icon from '../ui/Icon.svelte';
  import SolverFields from './SolverFields.svelte';
  import { solverCommands } from './fields.svelte.js';

  let { side, movable, collapsed = $bindable(false), onclose }: {
    side: Preferences['dockSide']; movable: boolean; collapsed?: boolean; onclose: () => void;
  } = $props();
  const session = getSession();
  const estimate = $derived(session.recording);
  const count = new Intl.NumberFormat();
  const size = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
  function bytes(n: number) {
    const unit = Math.min(4, Math.floor(Math.log10(n) / 3));
    return size.format(n / 1000 ** unit) + ' ' + ['B', 'kB', 'MB', 'GB', 'TB'][unit];
  }
</script>

<DockPanel label="Monitors" {side} {movable} bind:collapsed {onclose} options={[solverCommands(getWorkspace(), session)]}>
  <div class="form property-list c-scroll-region">
    <output aria-label="Estimated output size">
      <span>{count.format(estimate.columns)} {estimate.columns === 1 ? 'signal' : 'signals'}</span>
      {#if estimate.bytes && estimate.samples}
        <span>{count.format(estimate.samples)} samples</span>
        <span>≈{bytes(estimate.bytes)}</span>
      {:else}
        <span>{bytes(estimate.rowBytes)}/sample</span>
      {/if}
    </output>
    <SolverFields group="Monitors" />
    {#if estimate.issue}<p role="alert">{estimate.issue}</p>{/if}
    {#each session.monitors as { scope, signals } (scope)}
      {@const selected = signals.filter(signal => signal.checked)}
      {@const names = selected.map(signal => signal.checked === 'mixed' ? signal.name + ' (partial)' : signal.name).join(', ')}
      <details class="c-details">
        <summary>
          <Icon name="chevron" />
          <span class="scope">{scope}</span>
          <span class="names" title={names}>{names}</span>
          <span class="count">{selected.length} / {signals.length}</span>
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
  </div>
</DockPanel>

<style>
  .form { flex: 1; padding: var(--spacing-xs) var(--spacing-md) var(--spacing-md); }
  output { display: flex; align-items: center; flex-wrap: wrap; gap: var(--spacing-xs) var(--spacing-md); min-height: var(--control-height); }
  output, .names, .count, small { color: var(--color-text-2); font: var(--type-compact); font-variant-numeric: tabular-nums; }
  output span, .count { white-space: nowrap; }
  details { border-top: 1px solid var(--color-divider); }
  details:last-child { border-bottom: 1px solid var(--color-divider); }
  summary { padding-block: var(--spacing-xs); }
  summary :global(svg), .count { flex: none; }
  .scope { min-width: min(10ch, 26%); }
  .names { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  details[open] .names { visibility: hidden; }
  .signals { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr)); gap: var(--spacing-xs); padding-block: var(--spacing-xs) var(--spacing-sm); }
  button[aria-pressed="true"], button[aria-pressed="mixed"] { background: var(--color-selected); }
  p { margin: var(--spacing-xs) 0; color: var(--color-error); }
</style>
