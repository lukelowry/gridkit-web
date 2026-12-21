<script lang="ts" generics="Key extends string">
  import type { Attachment } from 'svelte/attachments';

  let { id, label, options, value, disabled = false, compact = false, onchange }: {
    id: string; label: string; options: readonly { id: Key; label: string; controls: string; attach?: Attachment<HTMLButtonElement> }[];
    value: Key; disabled?: boolean; compact?: boolean; onchange: (key: Key) => void;
  } = $props();

  function step(event: KeyboardEvent, index: number) {
    const count = options.length;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1
      : event.key === 'ArrowLeft' ? (index + count - 1) % count : event.key === 'ArrowRight' ? (index + 1) % count : null;
    if (next === null) return;
    event.preventDefault();
    const key = options[next]!.id;
    onchange(key);
    document.getElementById(id + '-' + key)?.focus();
  }
</script>

<div class={{ compact }} role="tablist" aria-label={label}>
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
  .compact button { flex: none; min-height: var(--control-height); border: 0; padding-inline: var(--spacing-md); border-radius: var(--radius-md) var(--radius-md) 0 0; }
  .compact button[aria-selected="true"] { background: var(--color-surface-1); color: var(--color-text-1); }
  @container (max-width: 22rem) { .compact button { padding-inline: var(--spacing-xs); } }
  @media (forced-colors: active) { .compact button[aria-selected="true"] { text-decoration: underline; } }
  @media (max-width: 767px), (any-pointer: coarse) { button { min-height: var(--spacing-touch-h); } }
</style>
