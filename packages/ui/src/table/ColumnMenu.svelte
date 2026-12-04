<script lang="ts">
  import type { CaseDocument } from '@gridkit/library';
  import Dialog from '../ui/Dialog.svelte';
  import Menu from '../ui/Menu.svelte';
  import { outputLabel } from '../simulation/channels.js';
  import type { Derived } from '../simulation/derived.js';

  // A derived column's menu: how it is calculated.
  let { document, output, at, label, onclose }: {
    document: CaseDocument; output: Derived; at: { x: number; y: number }; label: string; onclose: () => void;
  } = $props();
  let details = $state(false);
  const inputs = $derived(output.inputs.map(input => `${outputLabel(input.output)} (${input.output}${input.port ? ` at ${input.port}` : ''})`));
</script>

{#if details}
  <Dialog label={output.label} compact {onclose}>
    <div class="property-list">
      {#if output.output === 'busFrequency'}
        <div class="property-row"><span>Case frequency</span><strong>{document.info.params.freq_base} Hz</strong></div>
      {/if}
      <div class="property-row"><span>Inputs</span><span>{inputs.join(', ')}</span></div>
      <div class="property-row"><span>Calculation</span><span>{output.calculation}</span></div>
      <div class="property-row"><span>Unit</span><span>{output.unit}</span></div>
      {#if output.stepped}
        <div class="property-row"><span>None at</span><span>The first sample, missing inputs, equal times, a step across a scheduled event</span></div>
      {/if}
    </div>
  </Dialog>
{:else}
  <Menu {at} {label} groups={[[{ label: 'Calculation details', popup: 'dialog', run: () => { details = true; } }]]}
    onclose={() => queueMicrotask(() => { if (!details) onclose(); })} />
{/if}
