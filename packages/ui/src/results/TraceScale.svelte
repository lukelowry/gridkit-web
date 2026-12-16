<script lang="ts">
  import AxisExtents from './AxisExtents.svelte';
  import type { Colormap } from 'latkit';
  import {
    paletteCss, referenced, traceColormap, traceColorSource, traceScaleKey, type RunSession, type TraceColorScale,
  } from '@gridkit/workspace';
  import { getSession, getWorkspace } from '../context.js';
  import MappingSection from '../network/mappings/MappingSection.svelte';
  import ScaleRow from '../network/mappings/ScaleRow.svelte';
  import MeasureChoices from '../network/mappings/MeasureChoices.svelte';
  import Icon from '../ui/Icon.svelte';
  import { themeColors } from '../ui/theme.js';
  import PaletteChoices from '../network/mappings/PaletteChoices.svelte';

  let { run, previous, ends, onclose }: {
    run: RunSession; previous: boolean;
    /** The ends the plot's colors map through, as its view reports them. */
    ends: [number, number] | null;
    onclose: () => void;
  } = $props();
  const { preferences } = getWorkspace(), session = getSession();
  const monitor = $derived(session.monitor);
  const format = (n: number) => Number(n.toPrecision(4)).toString();
  const quantity = $derived(run.trace.axes.y);
  const source = $derived(traceColorSource(monitor.colorBy, run.trace.axes.x, quantity, run.trace.color, run.trace.basis));
  const scale = $derived(source ? monitor.colorScales?.[source.key] : undefined);
  function setScale(change: { range?: TraceColorScale['range']; palette?: TraceColorScale['palette']; centerZero?: boolean }) {
    if (!source) return;
    const scales = { ...monitor.colorScales };
    const { range, centerZero, palette } = { ...scale, ...change };
    const next: TraceColorScale = {};
    if (range) next.range = range;
    if (palette) next.palette = palette;
    if (centerZero && (!range || range[0] < 0 && range[1] > 0)) next.centerZero = true;
    if (Object.keys(next).length) scales[source.key] = next; else delete scales[source.key];
    preferences.setPlot({ ...preferences.plot, colorScales: scales });
  }
  const selectedPalette = $derived(source ? scale?.palette : preferences.plot?.palette ? monitor.palette : undefined);
  const id = $props.id();
  const map = $derived.by(() => {
    void preferences.theme; void preferences.contrast;
    return traceColormap(monitor, themeColors({ trace: '--color-primary-text' }).trace, source);
  });
  function paint(palette?: Colormap) {
    if (source) { setScale({ palette }); return; }
    const next = { ...preferences.plot };
    if (palette === undefined) delete next.palette; else next.palette = palette;
    preferences.setPlot(next);
  }
</script>

<MappingSection title="Trace Scales">
  {#each ['x', 'y'] as const as axis (axis)}
    {@const key = axis === 'x' ? 'xRange' : 'yRange'}
    {@const signal = traceScaleKey(run.trace.axes[axis], axis === 'y' ? run.trace.basis : 'value')}
    {@const fixed = monitor[key]?.[signal]}
    {@const automatic = axis === 'x' && !run.trace.axes.x && monitor.follow ? 'Auto' : 'Whole simulation'}
    <ScaleRow name={axis.toUpperCase()} label={'Trace ' + axis.toUpperCase() + ' scale'} detail={fixed?.join(' to ') ?? automatic}>
      {#if axis === 'y' && quantity}
        <fieldset class="c-options" disabled={previous}>
          <legend>Display</legend>
          <MeasureChoices output={quantity.output} unit={quantity.unit} value={run.trace.basis} onchange={basis => run.trace.measure(basis)} />
        </fieldset>
      {/if}
      <AxisExtents autoLabel={automatic} range={fixed} onchange={range => {
        const ranges = { ...monitor[key] };
        if (range) ranges[signal] = range; else delete ranges[signal];
        preferences.setPlot({ ...preferences.plot, [key]: ranges });
      }} />
      {#if axis === 'y' && referenced(run.trace.basis)}
        <fieldset class="c-options" disabled={previous}>
          <legend>Reference at {(run.trace.reference ?? run.range[0]).toFixed(2)} s</legend>
          <button class="c-action" type="button" disabled={run.trace.reference === null} onclick={() => { onclose(); run.trace.measure(run.trace.basis, null); }}><Icon name="reference" />From start</button>
          <button class="c-action" type="button" disabled={!run.recorded} onclick={() => { onclose(); run.trace.measure(run.trace.basis, run.playhead.time); }}><Icon name="reference" />From current time</button>
        </fieldset>
      {/if}
    </ScaleRow>
  {/each}
  <ScaleRow name="Color" label="Trace color scale" swatch={paletteCss(map)}>
    {#if source}
      {#key source.key}
        <AxisExtents range={scale?.range} label={[source.name, source.unit && '(' + source.unit + ')'].filter(Boolean).join(' ')}
          onchange={range => setScale(range ? { range } : { range: undefined })} />
        {#if ends && !scale?.range}<span class="c-options__label">{ends.map(format).join(' to ')}</span>{/if}
        {#if !source.time}
          <label class="c-action"><input type="checkbox" checked={!!scale?.centerZero} disabled={!!scale?.range && (scale.range[0] >= 0 || scale.range[1] <= 0)}
            onchange={e => setScale({ centerZero: e.currentTarget.checked })} />Center at zero</label>
        {/if}
      {/key}
    {/if}
    <div class="c-options">
      <label class="c-action"><input type="radio" name={id} checked={!selectedPalette} onchange={() => paint()} />Default</label>
      {#if typeof selectedPalette === 'object'}
        <label class="c-action"><input type="radio" name={id} checked />Custom palette</label>
      {/if}
    </div>
    <PaletteChoices name={id} categorical={!source} diverging={!!scale?.centerZero} selected={selectedPalette} onchange={paint} />
  </ScaleRow>
</MappingSection>
