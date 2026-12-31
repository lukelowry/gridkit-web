<script lang="ts">
  import { outputIds } from 'formats';
  import type { Derived } from 'solver';
  import Dialog from 'ui/Dialog.svelte';
  import Menu from 'ui/Menu.svelte';

  // A calculated column's menu: how it is calculated.
  let { output, baseHz, at, onclose }: {
    output: Derived; baseHz: number; at: { readonly x: number; readonly y: number }; onclose: () => void;
  } = $props();
  let details = $state(false);
</script>

{#if details}
  <Dialog label={output.label} compact {onclose}>
    <div class="property-list">
      {#if output.output === 'busFrequency'}
        <div class="property-row"><span>Case frequency</span><strong>{baseHz} Hz</strong></div>
      {/if}
      <div class="property-row"><span>Input</span><span>{outputIds.angle}</span></div>
      <div class="property-row"><span>Calculation</span><span>{output.calculation}</span></div>
      <div class="property-row"><span>Unit</span><span>{output.unit}</span></div>
      <div class="property-row"><span>Held at</span><span>First sample, repeated times, event crossings</span></div>
      <div class="property-row"><span>No value</span><span>Missing angle</span></div>
    </div>
  </Dialog>
{:else}
  <Menu {at} label={output.label + ' column options'} groups={[[{ label: 'Calculation details', popup: 'dialog', run: () => { details = true; } }]]}
    onclose={() => queueMicrotask(() => { if (!details) onclose(); })} />
{/if}
