<script lang="ts">
  import { bases } from 'case';
  import Icon from 'ui/Icon.svelte';
  import { basisIcons } from './icons.js';
  import type { MappingRow } from './rows.js';

  let { row }: { row: MappingRow } = $props();
</script>

<span class="c-action__label">{row.name}</span>
<small class="c-action__detail">
  {#each row.reads as read, index (index)}
    {#if index}, {/if}{row.signalLabel(read.output)}{#if read.basis !== 'value'}<Icon name={basisIcons[read.basis]} /><span class="sr-only">{bases[read.basis].label}</span>{/if}
  {/each}
</small>

<style>
  .c-action__detail :global(svg) { width: 12px; height: 12px; margin-inline-start: 1px; vertical-align: -2px; }
</style>
