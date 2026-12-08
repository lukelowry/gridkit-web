<script lang="ts">
  import AxisBounds from './AxisBounds.svelte';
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
  const quantity = $derived(run.axes.y);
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
</script>

<MappingSection title="Trace Scales">
  {#each ['x', 'y'] as const as axis (axis)}
    {@const key = axis === 'x' ? 'xRange' : 'yRange'}
    <ScaleRow name={axis.toUpperCase()} label={'Trace ' + axis.toUpperCase() + ' scale'} detail={monitor[key]?.join(' to ') ?? 'Auto'}>
      {#if axis === 'y' && quantity}
        <fieldset class="c-options" disabled={previous}>
          <legend>Display</legend>
          <MeasureChoices output={quantity.output} unit={quantity.unit} value={run.basis} onchange={basis => run.measure(basis)} />
        </fieldset>
      {/if}
      <AxisBounds range={monitor[key]} onchange={range => preferences.setPlot({ ...preferences.plot, [key]: range })} />
      {#if axis === 'y' && referenced(run.basis)}
        <fieldset class="c-options" disabled={previous}>
          <legend>Reference at {(run.reference ?? run.range[0]).toFixed(2)} s</legend>
          <button class="c-action" type="button" disabled={run.reference === null} onclick={() => { onclose(); run.measure(run.basis, null); }}><Icon name="reference" />From start</button>
          <button class="c-action" type="button" disabled={!run.recorded} onclick={() => { onclose(); run.measure(run.basis, run.playhead.time); }}><Icon name="reference" />From current time</button>
        </fieldset>
      {/if}
    </ScaleRow>
  {/each}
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
