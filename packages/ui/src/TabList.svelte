<script lang="ts" generics="Key extends string">
  import type { Attachment } from 'svelte/attachments';
  import { rove } from './focus.js';

  let { id, label, options, value, disabled = false, onchange }: {
    id: string; label: string; options: readonly { id: Key; label: string; controls: string; attach?: Attachment<HTMLButtonElement> }[];
    value: Key; disabled?: boolean; onchange: (key: Key) => void;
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

<div role="tablist" aria-label={label}>
  {#each options as option, i (option.id)}
    <button type="button" role="tab" {@attach option.attach} id="{id}-{option.id}" aria-selected={value === option.id} aria-controls={option.controls}
      data-label={option.label} tabindex={value === option.id ? 0 : -1} {disabled} onclick={() => onchange(option.id)} onkeydown={event => step(event, i)}>
      {option.label}
    </button>
  {/each}
</div>

<style>
  /* A word each, and a line under the one shown. */
  div { display: flex; }
  button { position: relative; flex: none; min-block-size: var(--tab-height, var(--control-height)); padding-block: 0; border: 0; color: var(--color-text-3); }
  /* As wide as it is when shown, so choosing one moves none. */
  button::before { content: attr(data-label); display: block; block-size: 0; overflow: hidden; visibility: hidden; font-weight: var(--weight-emphasis); }
  button:is(:hover:not(:disabled), [aria-selected="true"]) { color: var(--color-text-1); }
  button[aria-selected="true"] { font-weight: var(--weight-emphasis); }
  button[aria-selected="true"]::after { content: ''; position: absolute; inset: calc(50% + 0.5lh + 5px) var(--spacing-md) auto; block-size: 2px; border-radius: 1px; background: var(--color-primary-text); }
  @container (max-width: 20rem) { button { padding-inline: var(--spacing-sm); } button[aria-selected="true"]::after { inset-inline: var(--spacing-sm); } }
  @media (forced-colors: active) { button[aria-selected="true"]::after { background: Highlight; } }
</style>
