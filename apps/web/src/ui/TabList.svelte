<script lang="ts" generics="Key extends string">
  import type { Attachment } from 'svelte/attachments';
  import { rove } from './focus.js';

  let { id, label, options, value, disabled = false, dock = false, onchange }: {
    id: string; label: string; options: readonly { id: Key; label: string; controls: string; attach?: Attachment<HTMLButtonElement> }[];
    value: Key; disabled?: boolean; dock?: boolean; onchange: (key: Key) => void;
  } = $props();

  function step(event: KeyboardEvent, index: number) {
    const next = rove(event.key, index, options.length, ['ArrowLeft', 'ArrowRight']);
    if (next === undefined) return;
    event.preventDefault();
    const key = options[next]!.id;
    onchange(key);
    document.getElementById(id + '-' + key)?.focus();
  }
</script>

<div class={{ dock }} role="tablist" aria-label={label}>
  {#each options as option, i (option.id)}
    <button type="button" role="tab" {@attach option.attach} id="{id}-{option.id}" aria-selected={value === option.id} aria-controls={option.controls}
      tabindex={value === option.id ? 0 : -1} {disabled} onclick={() => onchange(option.id)} onkeydown={event => step(event, i)}>
      {option.label}
    </button>
  {/each}
</div>

<style>
  div { display: flex; gap: var(--spacing-2xs); }
  button { flex: 1; min-height: 26px; padding: var(--spacing-2xs) var(--spacing-sm); color: var(--color-text-2); font: var(--type-label); }
  button[aria-selected="true"] { background: var(--color-selected); color: var(--color-primary-text); border-color: var(--color-selection-border); }
  .dock { gap: 0; }
  .dock button { flex: none; min-block-size: var(--workspace-header-height); padding-inline: var(--spacing-md);
    border: 0; border-bottom: 1px solid transparent; border-radius: 0; }
  .dock button[aria-selected="true"] { background: var(--color-surface-1); color: var(--color-text-1); }
  @container (max-width: 18rem) { .dock button { padding-inline: var(--spacing-sm); } }
  @media (forced-colors: active) { .dock button[aria-selected="true"] { text-decoration: underline; } }
  @media (max-width: 767px), (any-pointer: coarse) { button { min-height: var(--spacing-touch-h); } }
</style>
