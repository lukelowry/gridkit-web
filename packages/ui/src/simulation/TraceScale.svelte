<script lang="ts">
  import { untrack } from 'svelte';
  import type { Colormap } from 'latkit';
  import type { PreferencesState } from '../preferences/state.svelte.js';
  import { referenced } from '../domain/measure.js';
  import MappingSection from '../mappings/MappingSection.svelte';
  import ScaleRow from '../mappings/ScaleRow.svelte';
  import MeasureChoices from '../mappings/MeasureChoices.svelte';
  import Icon from '../ui/Icon.svelte';
  import type { RunSession } from './run.svelte.js';
  import { themeColors } from '../ui/color.js';
  import { paletteCss } from '../ui/ramps.js';
  import PaletteChoices from '../mappings/PaletteChoices.svelte';
  import { traceColormap, type MonitorOptions } from './plot.js';

  let { monitor, preferences, run, previous, onclose }: {
    monitor: MonitorOptions; preferences: PreferencesState; run: RunSession; previous: boolean; onclose: () => void;
  } = $props();
  const quantity = $derived(run.plot?.quantity ?? run.quantity);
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
  let fixing = $state(false);
  const fixed = $derived(fixing || !!monitor.valueRange);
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

<MappingSection title="Trace Scales">
  <ScaleRow name="Value" label="Trace value scale" detail={monitor.valueRange?.join(' to ') ?? 'Auto'}>
    <fieldset class="c-options" disabled={previous || !run.quantity}>
      <legend>Display</legend>
      <MeasureChoices output={quantity?.output ?? ''} unit={quantity?.unit} value={run.basis} onchange={basis => run.measure(basis)} />
    </fieldset>
    <fieldset class="c-options">
      <legend>Bounds</legend>
      <label class="c-action"><input type="radio" name={id + '-bounds'} checked={!fixed} onchange={() => {
        fixing = false; low = high = undefined; preferences.setPlot({ ...preferences.plot, valueRange: null });
      }} />Auto</label>
      <label class="c-action"><input type="radio" name={id + '-bounds'} checked={fixed} onchange={() => { fixing = true; }} />Fixed</label>
      {#if fixed}
        <div class="scale-range">
          <span class="c-field"><input type="number" aria-label="Minimum" step="any" bind:value={low} onchange={bounds} aria-invalid={invalid || undefined} /></span>
          <span class="c-field"><input type="number" aria-label="Maximum" step="any" bind:value={high} onchange={bounds} aria-invalid={invalid || undefined} /></span>
        </div>
        {#if invalid}<span class="c-options__label" role="status">Maximum must exceed minimum.</span>{/if}
      {/if}
    </fieldset>
    {#if referenced(run.basis)}
      <fieldset class="c-options" disabled={previous}>
        <legend>Reference at {(run.reference ?? run.range[0]).toFixed(2)} s</legend>
        <button class="c-action" type="button" disabled={run.reference === null} onclick={() => { onclose(); run.measure(run.basis, null); }}><Icon name="reference" />From start</button>
        <button class="c-action" type="button" disabled={!run.recorded} onclick={() => { onclose(); run.measure(run.basis, run.playhead.time); }}><Icon name="reference" />From current time</button>
      </fieldset>
    {/if}
  </ScaleRow>
  <ScaleRow name="Color" label="Trace color scale" swatch={paletteCss(map)}>
    <div class="c-options">
      <label class="c-action"><input type="radio" name={id} checked={!preferences.plot?.palette} onchange={() => paint()} />Default</label>
      {#if typeof preferences.plot?.palette === 'object'}
        <label class="c-action"><input type="radio" name={id} checked />Custom palette</label>
      {/if}
    </div>
    <PaletteChoices name={id} categorical selected={preferences.plot?.palette ? monitor.palette : undefined} onchange={paint} />
  </ScaleRow>
</MappingSection>
