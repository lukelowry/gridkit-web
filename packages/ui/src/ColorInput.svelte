<script lang="ts">
  import Swatch from './Swatch.svelte';
  import { colorHex } from './theme.js';

  let { label, value, unset, placeholder, id, disabled = false, onchange }: {
    label: string; value: string | undefined;
    /** What is drawn while the field is empty, as a CSS color or gradient, and its name there. */
    unset: string | undefined; placeholder: string;
    id: string; disabled?: boolean; onchange: (value: string | undefined) => void;
  } = $props();
  const key = $props.id();
  /** Why what is typed cannot be kept. */
  let error = $state('');
  $effect(() => { void value; error = ''; });
  /** What is typed as a hex color, or undefined where nothing is. */
  function read(text: string) {
    const hex = text.trim() ? colorHex(text.trim(), true) : undefined;
    error = hex === null ? 'Enter a CSS color.' : '';
    return hex;
  }
</script>

<span class="color">
  <Swatch label={label + ' picker'} color={value || unset} {disabled} {onchange} />
  <input {id} {disabled} {placeholder} aria-label={label} value={value ?? ''} spellcheck="false" autocapitalize="off"
    aria-invalid={!!error || undefined} aria-describedby={error ? key : undefined}
    oninput={({ currentTarget }) => { if (error) read(currentTarget.value); }}
    onchange={({ currentTarget: input }) => {
      const hex = read(input.value);
      if (hex === null) return;
      input.value = hex ?? '';
      onchange(hex);
    }} />
</span>
{#if error}<small class="c-error" id={key}>{error}</small>{/if}

<style>
  .color { display: flex; gap: var(--spacing-compact); min-width: 0; }
</style>
