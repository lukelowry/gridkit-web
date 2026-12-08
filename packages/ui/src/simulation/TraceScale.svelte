<script lang="ts">
  import { untrack } from 'svelte';
  import type { Colormap } from 'latkit';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import Flyout from '../ui/Flyout.svelte';
  import { themeColors } from '../ui/color.js';
  import { paletteCss } from '../ui/ramps.js';
  import PaletteChoices from '../mappings/PaletteChoices.svelte';
  import { traceColormap, type MonitorOptions } from './plot.js';

  let { monitor, preferences }: { monitor: MonitorOptions; preferences: PreferencesState } = $props();
  const id = $props.id();
  const map = $derived.by(() => {
    void preferences.theme; void preferences.contrast;
    return traceColormap(monitor, themeColors({ trace: '--color-primary-text' }).trace);
  });
  function paint(palette?: Colormap) {
    const next = { ...preferences.plot };
    if (palette === undefined) delete next.palette; else next.palette = palette;
    preferences.setPlot(next);
  }
  let low = $state<number>(), high = $state<number>();
  const invalid = $derived(low !== undefined && high !== undefined && high <= low);
  $effect(() => {
    const bounds = monitor.valueRange;
    untrack(() => { low = bounds?.[0]; high = bounds?.[1]; });
  });
  function bounds() {
    if (low !== undefined && high !== undefined && high > low) preferences.setPlot({ ...preferences.plot, valueRange: [low, high] });
  }
</script>

<div class="c-choice-group" role="group" aria-label="Traces">
  <p class="c-choice-label">Traces</p>
  <Flyout label="Trace colormap" width={240} data-picker-choice>
    <span class="c-action__label">Colormap</span><i class="c-ramp" style:background={paletteCss(map)}></i>
    {#snippet panel()}
      <div class="c-options">
        <label class="c-action"><input type="radio" name={id} checked={!preferences.plot?.palette} onchange={() => paint()} />Default</label>
        {#if typeof preferences.plot?.palette === 'object'}
          <label class="c-action"><input type="radio" name={id} checked />Custom palette</label>
        {/if}
      </div>
      <PaletteChoices name={id} categorical selected={preferences.plot?.palette ? monitor.palette : undefined} onchange={paint} />
    {/snippet}
  </Flyout>
  <Flyout label="Value bounds" width={240} data-picker-choice>
    <span class="c-action__label">Value bounds</span>
    <small class="c-action__detail">{monitor.valueRange?.join(' to ') ?? 'Auto'}</small>
    {#snippet panel()}
      <div class="c-options">
        <label class="c-action">Minimum<input class="bound" type="number" step="any" bind:value={low} onchange={bounds} aria-invalid={invalid || undefined} /></label>
        <label class="c-action">Maximum<input class="bound" type="number" step="any" bind:value={high} onchange={bounds} aria-invalid={invalid || undefined} /></label>
        {#if invalid}<span class="c-options__label" role="status">Maximum must exceed minimum.</span>{/if}
        <button type="button" class="c-action" onclick={() => { low = high = undefined; preferences.setPlot({ ...preferences.plot, valueRange: null }); }}>Auto</button>
      </div>
    {/snippet}
  </Flyout>
</div>

<style>
  .c-ramp { flex: none; width: 56px; }
  .bound { width: 50%; margin-inline-start: auto; }
</style>
