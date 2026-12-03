<script lang="ts">
  import type { CaseDocument } from '@gridkit/library';
  import Dialog from '../ui/Dialog.svelte';
  import Menu from '../ui/Menu.svelte';
  import type { FrequencySignal } from '../simulation/frequency.js';

  // A calculated column's menu: how it is calculated.
  let { document, signal, at, label, onclose }: {
    document: CaseDocument; signal: FrequencySignal; at: { x: number; y: number }; label: string; onclose: () => void;
  } = $props();
  let details = $state(false);
</script>

{#if details}
  <Dialog label={signal.label} compact {onclose}>
    <div class="property-list">
      <p>{signal.absolute ? 'Bus frequency adds the case frequency to the local frequency deviation.' : 'Frequency deviation measures the local change from the case frequency.'}</p>
      <div class="property-row"><span>Case frequency</span><strong>{document.info.params.freq_base} Hz</strong></div>
      <div class="property-row"><span>Input</span><span>Voltage angle (Va), radians</span></div>
      <div class="property-row"><span>Deviation (Hz)</span><span>Wrapped angle change / (2π × elapsed seconds)</span></div>
      <p>The first sample, missing angles, equal timestamps, and intervals crossing a scheduled event have no frequency estimate.</p>
    </div>
  </Dialog>
{:else}
  <Menu {at} {label} groups={[[{ label: 'Calculation details', popup: 'dialog', run: () => { details = true; } }]]}
    onclose={() => queueMicrotask(() => { if (!details) onclose(); })} />
{/if}
