<script lang="ts">
  import { channelLabel, type RunSession } from 'workspace';
  import Icon from '../ui/Icon.svelte';
  import { getWorkspace } from '../context.js';

  let { run }: { run: RunSession } = $props();
  const workspace = getWorkspace();
  const comparison = $derived(run.comparison), unit = $derived(comparison.quantity?.unit ?? '');
  const format = (n?: number) => n !== undefined && Number.isFinite(n) ? Number(n.toPrecision(4)).toString() : '—';
  function setTolerance(key: 'absolute' | 'relative', input: HTMLInputElement) {
    if (!input.checkValidity()) { input.reportValidity(); return; }
    comparison.configure({ tolerance: { ...comparison.tolerance, [key]: input.valueAsNumber } });
  }
</script>

<div class="validation">
  <div class="limits">
    <span class="reference" title="Reference solver"><Icon name="reference" /><bdi>{run.reference.solver.name}</bdi></span>
    <div class="tolerance" role="group" aria-label="Tolerance" title="Absolute tolerance + relative tolerance × |reference|">
      <label><span>Absolute tolerance{#if unit}<span class="field-unit">{unit}</span>{/if}</span>
        <input type="number" aria-label="Absolute tolerance" min="0" step="any" required disabled={run.frozen}
          value={comparison.tolerance.absolute} onchange={event => setTolerance('absolute', event.currentTarget)} />
      </label>
      <label><span>Relative tolerance</span>
        <input type="number" aria-label="Relative tolerance" min="0" step="any" required disabled={run.frozen}
          value={comparison.tolerance.relative} onchange={event => setTolerance('relative', event.currentTarget)} />
      </label>
    </div>
  </div>
  <table aria-label="Validation results">
    <thead><tr>
      <th scope="col">Solver</th><th scope="col">Result</th>
      <th scope="col" title="Maximum absolute error">Max |Δ|</th><th scope="col" title="Time-weighted root mean square error">RMSE</th>
      <th scope="col" title="Time-weighted mean error">Bias</th><th scope="col">Peak error</th>
      <th scope="col" title="Elements compared">Matched</th><th scope="col" title="Mean time compared per element">Coverage</th>
      <th scope="col" title="Samples outside tolerance">Outside</th>
    </tr></thead>
    <tbody>
      {#each comparison.results as { candidate, row, verdict, error } (candidate)}
        {@const stats = row?.stats}
        {@const worst = row?.worst}
        <tr>
          <th scope="row"><bdi>{candidate.solver.name}</bdi></th>
          <td data-label="Result" title={error}>
            <span class={['verdict', { pass: verdict === 'Pass', failed: verdict === 'Fail' || !!error }]}>
              {#if verdict === 'Pass'}<Icon name="check" />{:else if verdict !== 'Pending'}<Icon name="warning" />{/if}
              {verdict}
            </span>
          </td>
          <td data-label="Max |Δ|">{format(stats?.maximum)}</td>
          <td data-label="RMSE">{format(stats?.rmse)}</td>
          <td data-label="Bias">{format(stats?.bias)}</td>
          <td data-label="Peak error">
            {#if worst && stats?.maximum}
              <button type="button" disabled={run.frozen} title="Show peak error" onclick={() => {
                run.seek(stats.at);
                workspace.choose(worst.element);
                comparison.configure({ mode: 'error' });
              }}>{channelLabel(worst)} <span>{format(stats.at)} s</span></button>
            {:else}—{/if}
          </td>
          <td data-label="Matched">{row ? row.channels.length + ' / ' + row.total : '—'}</td>
          <td data-label="Coverage" title={stats ? stats.missing + ' missing samples' : undefined}>
            {stats ? format(row?.coverage) + ' / ' + format(row?.duration) + ' s' : '—'}
          </td>
          <td data-label="Outside">{stats ? stats.violations + ' / ' + stats.samples : '—'}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .validation { overflow: auto; font: var(--type-compact); font-variant-numeric: tabular-nums; }
  .limits, .reference, .tolerance, label, .verdict { display: flex; align-items: center; gap: var(--spacing-xs); }
  .limits { padding: var(--spacing-xs) var(--spacing-sm); flex-wrap: wrap; }
  .reference { font: var(--type-label); margin-inline-end: auto; }
  .reference :global(svg), label, thead { color: var(--color-text-2); }
  .tolerance { gap: var(--spacing-sm); flex-wrap: wrap; }
  input { width: 6rem; text-align: right; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: var(--spacing-xs) var(--spacing-sm); text-align: right; white-space: nowrap; border-block-start: 1px solid var(--color-divider); }
  th { font: var(--type-label); }
  th:first-child, th:nth-child(2) { text-align: left; }
  tbody tr:hover { background: var(--color-row-hover); }
  .pass { color: var(--color-success); }
  .failed { color: var(--color-error); }
  button { color: var(--color-primary-text); }
  button span { margin-inline-start: var(--spacing-xs); color: var(--color-text-2); }
  @container results (max-width: 52rem) {
    label { flex-direction: column; align-items: start; }
    .tolerance { width: 100%; justify-content: space-between; }
    input { width: 100%; }
    .tolerance label { flex: 1; min-width: 8rem; }
    thead { position: absolute; clip-path: inset(100%); }
    table, tbody { display: block; }
    tbody tr { display: grid; grid-template-columns: 1fr auto; align-items: center; border-top: 1px solid var(--color-divider); }
    th, td { border: 0; }
    td[data-label]:not(:nth-child(2)) { grid-column: 1 / -1; display: flex; justify-content: space-between; align-items: center; }
    td:not(:nth-child(2))::before { content: attr(data-label); color: var(--color-text-2); }
  }
</style>
