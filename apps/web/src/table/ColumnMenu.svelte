<script lang="ts">
  import type { CaseDocument } from 'solver';
  import Dialog from '../ui/Dialog.svelte';
  import Menu from '../ui/Menu.svelte';
  import { outputIds } from 'solver';
  import type { Derived } from 'workspace';

  // A derived column's menu: how it is calculated.
  let { document, output, at, label, onclose }: {
    document: CaseDocument; output: Derived; at: { x: number; y: number }; label: string; onclose: () => void;
  } = $props();
  let details = $state(false);
</script>

{#if details}
  <Dialog label={output.label} compact {onclose}>
    <div class="property-list">
      {#if output.output === 'busFrequency'}
        <div class="property-row"><span>Case frequency</span><strong>{document.details.baseHz} Hz</strong></div>
      {/if}
      <div class="property-row"><span>Input</span><span>{outputIds.angle}</span></div>
      <div class="property-row"><span>Calculation</span><span>{output.calculation}</span></div>
      <div class="property-row"><span>Unit</span><span>{output.unit}</span></div>
      <div class="property-row"><span>Held at</span><span>The first sample, equal times, a step across a scheduled event</span></div>
      <div class="property-row"><span>None at</span><span>A missing angle</span></div>
    </div>
  </Dialog>
{:else}
  <Menu {at} {label} groups={[[{ label: 'Calculation details', popup: 'dialog', run: () => { details = true; } }]]}
    onclose={() => queueMicrotask(() => { if (!details) onclose(); })} />
{/if}
