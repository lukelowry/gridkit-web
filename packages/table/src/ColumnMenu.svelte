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
  const rows = $derived([
    ...output.output === 'busFrequency' ? [['Case frequency', baseHz + ' Hz']] : [],
    ['Input', outputIds.angle], ['Calculation', output.calculation], ['Unit', output.unit],
    ['Held at', 'First sample, repeated times, event crossings'], ['No value', 'Missing angle'],
  ]);
</script>

{#if details}
  <Dialog label={output.label} compact {onclose}>
    <dl class="property-list">
      {#each rows as [name, value] (name)}<div class="property-row"><dt>{name}</dt><dd>{value}</dd></div>{/each}
    </dl>
  </Dialog>
{:else}
  <Menu {at} label={output.label + ' column options'} groups={[[{ label: 'Calculation details', popup: 'dialog', run: () => { details = true; } }]]}
    onclose={() => queueMicrotask(() => { if (!details) onclose(); })} />
{/if}

<style>
  dl { margin: 0; }
</style>
