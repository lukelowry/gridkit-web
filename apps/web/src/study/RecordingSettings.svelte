<script lang="ts">
  import { getSession, getWorkspace } from '../context.js';

  const session = getSession(), workspace = getWorkspace();
  const { study } = session;
  const estimate = $derived(session.recording);
  const selection = $derived(study.value.monitored_variables);
  const selected = $derived(workspace.selected?.collection === 'buses' ? session.document.number(workspace.selected) : null);
  const count = new Intl.NumberFormat();
  const size = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
  function bytes(n: number) {
    const unit = Math.min(4, Math.floor(Math.log10(n) / 3));
    return size.format(n / 1000 ** unit) + ' ' + ['B', 'kB', 'MB', 'GB', 'TB'][unit];
  }

  const description = $derived.by(() => {
    if (selection === undefined) return 'All bus voltages and angles, generator speed deviations and mapped signals.';
    const { busNumbers, valid } = session.monitorClasses;
    if (!valid) return '';
    if (busNumbers.length)
      return 'Voltage and angle at ' + (busNumbers.length === 1 ? 'bus ' : 'buses ') + busNumbers.join(', ') + '.';
    return 'Using the monitored variables in Solver JSON.';
  });
</script>

<section aria-label="Recording" class="recording">
  <h3>Recording</h3>
  <div class="choices">
    <button type="button" aria-pressed={selection === undefined} onclick={() => session.recordNetwork()}>Full network</button>
    <button type="button" onclick={() => session.recordMapped()}>Mapped signals only</button>
    {#if selected !== null}
      <button type="button" onclick={() => session.recordBuses(String(selected))}>Bus {selected} only</button>
    {/if}
  </div>
  {#if description}<p>{description}</p>{/if}
  <div class="choices">
    <input aria-label="Bus numbers" placeholder="Bus numbers, separated by commas" bind:value={study.busNumbers}
      oninput={() => study.busError = ''} aria-invalid={!!study.busError}
      onkeydown={event => { if (event.key === 'Enter') session.recordBuses(study.busNumbers); }} />
    <button type="button" disabled={!study.busNumbers.trim()} onclick={() => session.recordBuses(study.busNumbers)}>Record only these buses</button>
  </div>
  {#if study.busError}<p class="issue" role="alert">{study.busError}</p>{/if}
  <details>
    <summary>Choose signals by class</summary>
    {#each session.monitorClasses.groups as group (group.scope)}
      {#if group.variables.length}
        <fieldset>
          <legend>{group.scope}</legend>
          <div class="choices">
            {#each group.variables as variable (variable.name)}
              <label title={variable.description}>
                <input type="checkbox" checked={variable.checked === true} indeterminate={variable.checked === 'mixed'}
                  disabled={!variable.toggle} onchange={() => {
                    if (variable.toggle) study.update({ ...study.value, monitored_variables: variable.toggle() }, false);
                  }} />
                {variable.name}
              </label>
            {/each}
          </div>
        </fieldset>
      {/if}
    {/each}
  </details>
  <output aria-label="Estimated recording size">
    {count.format(estimate.columns)} {estimate.columns === 1 ? 'signal' : 'signals'}
    {#if estimate.bytes && estimate.samples}
      across about {count.format(estimate.samples)} samples, {bytes(estimate.bytes)} of raw data
    {:else}
      at {bytes(estimate.rowBytes)} per sample
    {/if}
  </output>
  {#if estimate.issue}<p class="issue" role="alert">{estimate.issue}</p>
  {:else if estimate.bytes && estimate.bytes >= 100_000_000}
    <p>For a smaller recording, choose fewer buses or increase the output interval. Plots and derived signals use additional storage.</p>
  {/if}
</section>

<style>
  .recording { display: grid; gap: var(--spacing-sm); margin-top: 12px; }
  .choices, label { display: flex; align-items: center; gap: var(--spacing-xs); flex-wrap: wrap; }
  label { min-height: var(--control-height); margin-right: var(--spacing-sm); }
  input:not([type]) { min-width: 9rem; flex: 1; }
  fieldset { margin-top: var(--spacing-xs); }
  summary { cursor: pointer; padding-block: var(--spacing-xs); }
  p { margin: 0; color: var(--color-text-2); }
  output { font-variant-numeric: tabular-nums; }
  .issue { color: var(--color-error); }
</style>
