<script lang="ts" generics="T extends string | number">
  import { onDestroy } from 'svelte';
  import { errorMessage } from 'ui';
  import type { Issue } from './values.js';

  let { label, value, parse, placeholder, onissue, onchange }: {
    label: string; value: T | undefined; parse: (text: string) => T;
    /** What an empty field stands for. */
    placeholder: string;
    onissue: Issue; onchange: (value: T | undefined) => void;
  } = $props();
  const key = $props.id();
  let error = $state('');
  function check(input: HTMLInputElement, apply: boolean) {
    const text = input.value.trim();
    try {
      const next = text ? parse(text) : undefined;
      if (apply) onchange(next);
      error = '';
    } catch (cause) { error = errorMessage(cause); }
    onissue(key, error);
    input.setCustomValidity(error);
  }
  onDestroy(() => onissue(key));
</script>

<input aria-label={label} value={value ?? ''} {placeholder} aria-invalid={!!error || undefined} aria-describedby={error ? key : undefined}
  oninput={({ currentTarget }) => check(currentTarget, false)} onchange={({ currentTarget }) => check(currentTarget, true)} />
{#if error}<small id={key}>{error}</small>{/if}

<style>
  input { flex: 1; min-width: 0; width: 100%; }
  small { color: var(--color-text); }
</style>
