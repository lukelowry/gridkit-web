<script lang="ts">
  import { channelLabel, type RunSession } from 'workspace';
  import Icon from '../ui/Icon.svelte';
  import { getWorkspace } from '../context.js';

  let { run }: { run: RunSession } = $props();
  const workspace = getWorkspace();
  const comparison = $derived(run.comparison), unit = $derived(comparison.quantity?.unit ?? '');
  const format = (n: number) => Number.isFinite(n) ? Number(n.toPrecision(5)).toString() : '—';
  const count = new Intl.NumberFormat();
  const limits = ['absolute', 'relative'] as const;

  function setTolerance(key: typeof limits[number], input: HTMLInputElement) {
    if (!input.checkValidity()) {
      input.reportValidity();
      input.value = String(comparison.tolerance[key]);
      return;
    }
    if (input.valueAsNumber !== comparison.tolerance[key])
      comparison.configure({ tolerance: { ...comparison.tolerance, [key]: input.valueAsNumber } });
  }
</script>

<div class="validation c-scroll-region">
  <section class="settings" aria-label="Validation settings">
    <label>
      <span><Icon name="reference" />Reference</span>
      <select value={run.reference.solver.address} title={run.reference.solver.name}
        onchange={event => comparison.configure({ reference: run.executions[event.currentTarget.selectedIndex]! })}>
        <button type="button"><selectedcontent></selectedcontent></button>
        {#each run.executions as execution (execution.solver.address)}
          <option value={execution.solver.address} disabled={!execution.recorded}>{execution.solver.name}</option>
        {/each}
      </select>
    </label>
    {#each limits as key (key)}
      {@const label = key === 'absolute' ? 'Absolute tolerance' : 'Relative tolerance'}
      <label title="Limit = absolute tolerance + relative tolerance × |reference|">
        <span>{label}{#if key === 'absolute' && unit}<span class="field-unit">{unit}</span>{/if}</span>
        <input aria-label={label} type="number" min="0" step="any" required
          disabled={!comparison.quantity} value={comparison.quantity ? comparison.tolerance[key] : undefined} onchange={event => setTolerance(key, event.currentTarget)} />
      </label>
    {/each}
  </section>
  <div class="reports" role="group" aria-label="Validation results">
    {#each comparison.results as { candidate, row, verdict, error, incomplete } (candidate)}
      {@const stats = row?.stats}
      {@const worst = row?.worst}
      <section aria-label={candidate.solver.name}>
        <header>
          <h3><bdi>{candidate.solver.name}</bdi></h3>
          <span role="status" class={['verdict', { pass: verdict === 'Pass', failed: verdict === 'Fail' || !!error }]}>
            {#if verdict === 'Pass'}<Icon name="check" />{:else if verdict !== 'Pending'}<Icon name="warning" />{/if}
            {verdict}
          </span>
        </header>
        {#if error}<p class="failed">{error}</p>{:else if incomplete}<p>{incomplete}</p>{/if}
        {#if row && stats}
          <div class="metrics">
            <dl>
              <div><dt>Maximum |Δ|</dt><dd>{format(stats.maximum)}<span class="field-unit">{unit}</span></dd></div>
              <div><dt title="Time-weighted root mean square error">RMSE</dt><dd>{format(stats.rmse)}<span class="field-unit">{unit}</span></dd></div>
              <div><dt title="Time-weighted mean error">Bias</dt><dd>{format(stats.bias)}<span class="field-unit">{unit}</span></dd></div>
              {#if worst && stats.maximum > 0}
                <div><dt>Peak error</dt><dd>
                  <button type="button" title="Show peak error" onclick={() => {
                    run.seek(stats.at);
                    workspace.choose(worst.element);
                    comparison.configure({ mode: 'error' });
                  }}>{channelLabel(worst)}<span class="field-unit">{format(stats.at)} s</span></button>
                </dd></div>
              {/if}
            </dl>
            <dl>
              <div><dt>Matched elements</dt><dd>{count.format(row.channels.length)} / {count.format(row.total)}</dd></div>
              <div><dt title="Mean time compared per element">Time compared</dt><dd>{format(stats.comparedSeconds)} / {format(row.duration)}<span class="field-unit">s</span></dd></div>
              {#if stats.excludedSeconds > 0}
                <div><dt title="One or both recordings lack a reading on each side of a switch">Excluded at events</dt><dd>{format(stats.excludedSeconds)}<span class="field-unit">s</span></dd></div>
              {/if}
              <div><dt>Outside tolerance</dt><dd>{count.format(stats.violations)} / {count.format(stats.samples)}</dd></div>
              <div><dt>Missing samples</dt><dd>{count.format(stats.missing)}</dd></div>
            </dl>
          </div>
        {:else if !error && verdict === 'Unavailable'}
          <p>No matching signal.</p>
        {/if}
      </section>
    {/each}
  </div>
</div>

<style>
  .validation { overflow: auto; font: var(--type-compact); overflow-wrap: anywhere; }
  .settings, .reports section { padding: var(--spacing-xs) var(--spacing-lg) var(--spacing-md); }
  .settings { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--spacing-sm);
    align-items: end; padding-block: var(--spacing-sm); border-bottom: 1px solid var(--color-divider); }
  label { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--spacing-xs); }
  label > span { font: var(--type-caption); color: var(--color-text-2); }
  label > input { margin: 0; }
  label :global(svg) { margin-inline-end: var(--spacing-xs); vertical-align: middle; }
  select { width: 100%; }
  .reports section + section { border-top: 1px solid var(--color-divider); }
  header, .verdict, dl > div { display: flex; align-items: center; gap: var(--spacing-xs); }
  header { min-height: var(--spacing-touch-h); gap: var(--spacing-md); }
  .verdict { font: var(--type-label); color: var(--color-text-2); }
  .pass { color: var(--color-success); }
  .failed { color: var(--color-error); }
  .metrics { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: var(--spacing-xl); }
  dl { margin: 0; }
  dl > div { justify-content: space-between; min-height: var(--control-height); border-top: 1px solid var(--color-divider); }
  dt { color: var(--color-text-2); }
  dd { text-align: end; font: var(--type-label); font-variant-numeric: tabular-nums; }
  dd button { color: var(--color-primary-text); padding-inline: var(--spacing-xs); margin-inline-end: calc(-1 * var(--spacing-xs)); }
  @container results (max-width: 38rem) {
    .metrics { display: block; }
    .settings, .reports section { padding-inline: var(--spacing-md); }
  }
</style>
