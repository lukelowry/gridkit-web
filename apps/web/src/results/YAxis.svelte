<script lang="ts">
  import { referenced, traceScaleKey, type RunSession } from 'workspace';
  import { getSession } from '../context.js';
  import MeasureChoices from '../mappings/MeasureChoices.svelte';
  import Icon from '../ui/Icon.svelte';
  import RangeFields from '../ui/RangeFields.svelte';

  let { run }: { run: RunSession } = $props();
  const session = getSession(), id = $props.id();
  const trace = $derived(run.trace);
  const quantity = $derived(trace.axes.y);
  const key = $derived(traceScaleKey(quantity, trace.basis));
  const range = $derived(session.monitor.yRange?.[key]);
  let fixed = $derived(!!range);
</script>

{#if quantity}
  <fieldset class="c-options">
    <legend>Display</legend>
    <MeasureChoices output={quantity.output} unit={quantity.unit} value={trace.basis} onchange={basis => trace.measure(basis)} />
  </fieldset>
{/if}
<fieldset class="c-options">
  <legend>Extents</legend>
  <label class="c-action"><input type="radio" name={id} checked={!fixed}
    onchange={() => { fixed = false; session.setPlotRange('yRange', key, null); }} />Whole simulation</label>
  <label class="c-action"><input type="radio" name={id} checked={fixed} onchange={() => { fixed = true; }} />Fixed</label>
  {#if fixed}
    <RangeFields {range} onchange={next => session.setPlotRange('yRange', key, next)} />
  {/if}
</fieldset>
{#if referenced(trace.basis)}
  <fieldset class="c-options">
    <legend>Reference at {(trace.reference ?? run.range[0]).toFixed(2)} s</legend>
    <button class="c-action" type="button" disabled={trace.reference === null} onclick={() => trace.measure(trace.basis, null)}>
      <Icon name="reference" />From start
    </button>
    <button class="c-action" type="button" disabled={!run.recorded} onclick={() => trace.measure(trace.basis, run.playhead.time)}>
      <Icon name="reference" />From current time
    </button>
  </fieldset>
{/if}
