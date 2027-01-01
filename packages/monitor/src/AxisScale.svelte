<script lang="ts">
  import { referenced } from 'case';
  import MeasureChoices from 'mapping/MeasureChoices.svelte';
  import { isStep } from 'run';
  import Icon from 'ui/Icon.svelte';
  import RangeFields from 'ui/RangeFields.svelte';
  import type { Monitor } from './monitor.svelte.js';

  let { monitor, axis }: { monitor: Monitor; axis: 'x' | 'y' } = $props();
  const id = $props.id();
  const { run, trace: { y, basis } } = $derived(monitor), limits = $derived(monitor.limits(axis));
  let fixed = $derived(!!limits);
</script>

{#if axis === 'y' && y && !isStep(y)}
  <fieldset class="c-options">
    <legend>Display</legend>
    <MeasureChoices output={y.output} unit={y.unit} value={basis} onchange={basis => monitor.select({ basis })} />
  </fieldset>
{/if}
<fieldset class="c-options">
  <legend>Extents</legend>
  <label class="c-action"><input type="radio" name={id} checked={!fixed}
    onchange={() => { fixed = false; monitor.limit(axis, null); }} />Whole simulation</label>
  <label class="c-action"><input type="radio" name={id} checked={fixed} onchange={() => { fixed = true; }} />Fixed</label>
  {#if fixed}
    <RangeFields range={limits} onchange={next => monitor.limit(axis, next)} />
  {/if}
</fieldset>
{#if run && axis === 'y' && referenced(basis)}
  {@const { recording } = run}
  <fieldset class="c-options">
    <legend>Reference at {(recording.reference ?? run.clock.range[0]).toFixed(2)} s</legend>
    <button class="c-action" type="button" disabled={recording.reference === null} onclick={() => { recording.reference = null; }}>
      <Icon name="reference" />From start
    </button>
    <button class="c-action" type="button" disabled={!run.recorded} onclick={() => { recording.reference = run.clock.time; }}>
      <Icon name="reference" />From current time
    </button>
  </fieldset>
{/if}
