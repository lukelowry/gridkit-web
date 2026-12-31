<script lang="ts">
  import { referenced } from 'case';
  import MeasureChoices from 'mapping/MeasureChoices.svelte';
  import Icon from 'ui/Icon.svelte';
  import RangeFields from 'ui/RangeFields.svelte';
  import type { Monitor } from './monitor.svelte.js';

  let { monitor }: { monitor: Monitor } = $props();
  const id = $props.id();
  const { y, basis } = $derived(monitor.trace), limits = $derived(monitor.limits('y'));
  const run = $derived(monitor.run!), { recording } = $derived(run);
  let fixed = $derived(!!limits);
</script>

{#if y}
  <fieldset class="c-options">
    <legend>Display</legend>
    <MeasureChoices output={y.output} unit={y.unit} value={basis} onchange={basis => monitor.select({ basis })} />
  </fieldset>
{/if}
<fieldset class="c-options">
  <legend>Extents</legend>
  <label class="c-action"><input type="radio" name={id} checked={!fixed}
    onchange={() => { fixed = false; monitor.limit('y', null); }} />Whole simulation</label>
  <label class="c-action"><input type="radio" name={id} checked={fixed} onchange={() => { fixed = true; }} />Fixed</label>
  {#if fixed}
    <RangeFields range={limits} onchange={next => monitor.limit('y', next)} />
  {/if}
</fieldset>
{#if referenced(basis)}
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
