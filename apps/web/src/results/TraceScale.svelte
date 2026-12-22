<script lang="ts">
  import AxisExtents from './AxisExtents.svelte';
  import { referenced, traceScaleKey, type RunSession } from 'workspace';
  import { getSession } from '../context.js';
  import MappingSection from '../mappings/MappingSection.svelte';
  import ScaleRow from '../mappings/ScaleRow.svelte';
  import MeasureChoices from '../mappings/MeasureChoices.svelte';
  import Icon from '../ui/Icon.svelte';

  let { run, onclose }: {
    run: RunSession;
    onclose: () => void;
  } = $props();
  const session = getSession();
  const monitor = $derived(session.monitor);
  const quantity = $derived(run.trace.axes.y);
</script>

<MappingSection title="Trace scales">
  {#each ['x', 'y'] as const as axis (axis)}
    {@const key = axis === 'x' ? 'xRange' : 'yRange'}
    {@const signal = traceScaleKey(run.trace.axes[axis], axis === 'y' ? run.trace.basis : 'value')}
    {@const fixed = monitor[key]?.[signal]}
    {@const automatic = axis === 'x' && !run.trace.axes.x && monitor.follow ? 'Auto' : 'Whole simulation'}
    <ScaleRow name={axis.toUpperCase()} label={'Trace ' + axis.toUpperCase() + ' scale'} detail={fixed?.join(' to ') ?? automatic}>
      {#if axis === 'y' && quantity}
        <fieldset class="c-options">
          <legend>Display</legend>
          <MeasureChoices output={quantity.output} unit={quantity.unit} value={run.trace.basis} onchange={basis => run.trace.measure(basis)} />
        </fieldset>
      {/if}
      <AxisExtents autoLabel={automatic} range={fixed} onchange={range => session.setPlotRange(key, signal, range)} />
      {#if axis === 'y' && referenced(run.trace.basis)}
        <fieldset class="c-options">
          <legend>Reference at {(run.trace.reference ?? run.range[0]).toFixed(2)} s</legend>
          <button class="c-action" type="button" disabled={run.trace.reference === null} onclick={() => { onclose(); run.trace.measure(run.trace.basis, null); }}><Icon name="reference" />From start</button>
          <button class="c-action" type="button" disabled={!run.recorded} onclick={() => { onclose(); run.trace.measure(run.trace.basis, run.playhead.time); }}><Icon name="reference" />From current time</button>
        </fieldset>
      {/if}
    </ScaleRow>
  {/each}
</MappingSection>
