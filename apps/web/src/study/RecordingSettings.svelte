<script lang="ts">
  import type { Command } from 'workspace';
  import { getSession, getWorkspace } from '../context.js';
  import Menu from '../ui/Menu.svelte';

  const session = getSession(), workspace = getWorkspace();
  const { study } = session;
  const estimate = $derived(session.recording);
  const id = $props.id();
  const selected = $derived(workspace.selected?.collection === 'buses' ? session.document.number(workspace.selected) : null);
  const count = new Intl.NumberFormat();
  const size = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 3 });
  function bytes(n: number) {
    const unit = Math.min(4, Math.floor(Math.log10(n) / 3));
    return size.format(n / 1000 ** unit) + ' ' + ['B', 'kB', 'MB', 'GB', 'TB'][unit];
  }

  const presets = $derived.by<Command[]>(() => {
    const choices: Command[] = [
      { label: 'Full network', run: () => session.recordNetwork() },
      { label: 'Mapped signals only', run: () => session.recordMapped() },
    ];
    const bus = selected;
    if (bus !== null) choices.push({ label: `Bus ${bus} only`, run: () => session.recordBuses(String(bus)) });
    return choices;
  });
</script>

<section aria-label="Recording" class="recording">
  <div class="heading">
    <h3>Recording</h3>
    <output aria-label="Estimated recording size">
      <span>{count.format(estimate.columns)} {estimate.columns === 1 ? 'signal' : 'signals'}</span>
      {#if estimate.bytes && estimate.samples}
        <span>{count.format(estimate.samples)} samples</span>
        <span>≈{bytes(estimate.bytes)}</span>
      {:else}
        <span>{bytes(estimate.rowBytes)}/sample</span>
      {/if}
    </output>
  </div>
  <div class="property-row">
    <label for={id + '-signals'}>Signals by class</label>
    <Menu label="Signals by class" groups={[session.recordingSignals, presets]} align="end">
      {#snippet trigger(popup, expanded)}
        <button id={id + '-signals'} type="button" class="c-select" aria-haspopup="menu" aria-expanded={expanded}
          aria-label={`Signals by class, ${session.recordingLabel}`} title={session.recordingLabel} popovertarget={popup}>
          <span>{session.recordingLabel}</span>
        </button>
      {/snippet}
    </Menu>
  </div>
  <div class="property-row">
    <label for={id + '-buses'}>Buses only</label>
    <div class="buses">
      <input id={id + '-buses'} aria-label="Bus numbers" placeholder="1, 2, 3" bind:value={study.busNumbers}
        oninput={() => study.busError = ''} aria-invalid={!!study.busError}
        onkeydown={event => { if (event.key === 'Enter') session.recordBuses(study.busNumbers); }} />
      <button type="button" disabled={!study.busNumbers.trim()} onclick={() => session.recordBuses(study.busNumbers)}>Apply</button>
    </div>
  </div>
  {#if study.busError}<p role="alert">{study.busError}</p>{/if}
  {#if estimate.issue}<p role="alert">{estimate.issue}</p>{/if}
</section>

<style>
  .recording { margin-top: 12px; }
  .heading, output, .buses { display: flex; align-items: center; }
  .heading, output { gap: var(--spacing-xs) var(--spacing-md); flex-wrap: wrap; }
  .heading { justify-content: space-between; padding-block: var(--spacing-md) var(--spacing-2xs); }
  .heading h3 { padding: 0; }
  output { color: var(--color-text-2); font: var(--type-compact); font-variant-numeric: tabular-nums; }
  output span { white-space: nowrap; }
  .buses { min-width: 0; gap: var(--spacing-xs); }
  .buses input { flex: 1; }
  .buses button { flex: none; padding-inline: var(--spacing-sm); }
  p { margin: var(--spacing-xs) 0; color: var(--color-error); }
</style>
