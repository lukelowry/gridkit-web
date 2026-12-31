<script lang="ts" generics="T extends string | number">
  import { errorMessage } from 'ui';

  let { label, value, parse, placeholder, onchange }: {
    label: string; value: T | undefined; parse: (text: string) => T;
    /** What an empty field stands for. */
    placeholder: string;
    onchange: (value: T | undefined) => void;
  } = $props();
  const key = $props.id();
  /** Why what is typed cannot be kept. */
  let error = $state('');
  $effect(() => { void value; error = ''; });
  function check(input: HTMLInputElement, keep: boolean) {
    const text = input.value.trim();
    try {
      const next = text ? parse(text) : undefined;
      error = '';
      if (keep) onchange(next);
    } catch (cause) { error = errorMessage(cause); }
  }
</script>

<input aria-label={label} value={value ?? ''} {placeholder} aria-invalid={!!error || undefined} aria-describedby={error ? key : undefined}
  oninput={({ currentTarget }) => check(currentTarget, false)} onchange={({ currentTarget }) => check(currentTarget, true)} />
{#if error}<small id={key}>{error}</small>{/if}

<style>
  input { flex: 1; min-width: 0; width: 100%; }
  small { color: var(--color-error); }
</style>
