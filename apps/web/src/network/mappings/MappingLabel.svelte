<script lang="ts">
  import { bases, basisIcons, type PropertyRow } from 'workspace';
  import Icon from '../../ui/Icon.svelte';

  let { row }: { row: PropertyRow } = $props();
</script>

<span class="c-action__label">{row.name}</span>
{#if row.reads.length}
  <small class="c-action__detail" title={row.reads.map(read => row.signalLabel(read.output)).join(', ')}>
    {#each row.reads as read, index (index)}
      {#if index}, {/if}{row.signalLabel(read.output)}{#if read.basis !== 'value'}<Icon name={basisIcons[read.basis]} /><span class="sr-only">{bases[read.basis].label}</span>{/if}
    {/each}
  </small>
{/if}

<style>
  .c-action__detail :global(svg) { width: 12px; height: 12px; margin-inline-start: 1px; vertical-align: -2px; }
</style>
