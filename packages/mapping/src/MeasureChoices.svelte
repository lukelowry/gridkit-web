<script lang="ts">
  import { bases } from 'case';
  import type { Basis } from 'solver';
  import Icon from 'ui/Icon.svelte';
  import { basisIcons } from './icons.js';

  let { output, unit, value, onchange }: {
    output: string; unit: string | undefined; value: Basis; onchange: (basis: Basis) => void;
  } = $props();
  const name = $props.id();
</script>

{#each Object.keys(bases) as key (key)}
  {@const basis = key as Basis}
  {@const unavailable = bases[basis].unavailable(output, unit)}
  <label class="c-action" title={unavailable || undefined}>
    <input type="radio" {name} checked={value === basis} disabled={!!unavailable} onchange={() => onchange(basis)} />
    {#if basis === 'value'}<span class="mark"></span>{:else}<Icon name={basisIcons[basis]} />{/if}{bases[basis].label}
  </label>
{/each}

<style>
  .mark { flex: none; width: var(--option-icon-size); }
</style>
