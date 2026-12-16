<script lang="ts">
  import type { IconName } from '@gridkit/workspace';
  import Icon from './Icon.svelte';

  let { label, sections, active, onselect }: {
    label: string;
    sections: readonly { id: string; label: string; icon: IconName }[];
    active: string | undefined;
    onselect: (id: string) => void;
  } = $props();
  const current = $derived(sections.find(section => section.id === active));
</script>

<nav aria-label={label}>
  {#each sections as section (section.id)}
    <button type="button" aria-current={active === section.id ? 'true' : undefined} onclick={() => onselect(section.id)}>
      <Icon name={section.icon} />{section.label}
    </button>
  {/each}
</nav>
<div class="picker">
  <Icon name={current?.icon ?? 'search'} />
  <select aria-label={label} value={active ?? ''} onchange={event => onselect(event.currentTarget.value)}>
    {#if !current}<option value="" disabled>Search results</option>{/if}
    {#each sections as section (section.id)}<option value={section.id}>{section.label}</option>{/each}
  </select>
</div>

<style>
  nav { overflow: auto; padding: var(--spacing-sm) var(--spacing-xs); border-inline-end: 1px solid var(--color-border); background: var(--color-surface-2); }
  button { display: flex; align-items: center; gap: var(--spacing-sm); width: 100%; min-height: var(--control-height); padding: 0 var(--spacing-sm); text-align: left; color: var(--color-text-2); font: var(--type-compact); }
  button[aria-current] { color: var(--color-primary-text); background: var(--color-selected); border-color: var(--color-selection-border); font-weight: 500; }
  button :global(svg), .picker :global(svg) { width: var(--option-icon-size); height: var(--option-icon-size); flex: none; }
  .picker { display: none; }
  @media (max-width: 767px) {
    nav { display: none; }
    .picker { display: flex; flex: none; align-items: center; gap: var(--spacing-sm); padding: var(--spacing-xs) var(--spacing-md); border-bottom: 1px solid var(--color-border); background: var(--color-surface-2); }
    select { flex: 1; min-width: 0; }
  }
</style>
