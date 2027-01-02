<script lang="ts">
  import PropertyRow from 'ui/PropertyRow.svelte';
  import type { FieldValue } from './fields.js';
  let { fields, label }: { fields: readonly FieldValue[]; label: string } = $props();
  const id = $props.id();
</script>

{#each fields as field, index (field.key)}
  {@const key = `${id}-${index}`}
  {@const named = { id: key, 'aria-label': label + ' ' + field.label, 'aria-describedby': field.unit ? key + '-unit' : undefined }}
  <PropertyRow label={field.label} unit={field.unit} title={field.key} id={key}>
    {#if field.multiline}<textarea {...named} rows="4" readonly value={field.text}></textarea>
    {:else}<input {...named} readonly value={field.text} />{/if}
  </PropertyRow>
{:else}
  <p class="c-empty">No {label.toLowerCase()}</p>
{/each}
<style>textarea { font-family: var(--font-mono); }</style>
