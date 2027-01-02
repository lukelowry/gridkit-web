<script lang="ts">
  import { colorHex } from './theme.js';

  let { label, color, disabled = false, onchange }: {
    label: string;
    /** A CSS color, or a gradient where there is no single one. */
    color: string | undefined;
    disabled?: boolean; onchange: (color: string) => void;
  } = $props();
  const hex = $derived(color ? colorHex(color, true) : null);
</script>

<!-- The browser's picker has no opacity, so a color keeps its own. -->
<input type="color" aria-label={label} {disabled} value={hex?.slice(0, 7) ?? '#808080'} style:--swatch={hex ?? color}
  oninput={({ currentTarget }) => onchange(currentTarget.value + (hex?.slice(7) ?? ''))} />

<style>
  input { flex: none; width: var(--control-height); height: var(--control-height); padding: var(--spacing-2xs); }
  input::-webkit-color-swatch-wrapper { padding: 0; }
  /* Edged as a ramp is. They cannot share a rule: a selector list is dropped whole where one of them is unknown. */
  input::-webkit-color-swatch { border: 0; border-radius: var(--radius-sm); background: var(--swatch) !important; box-shadow: var(--ramp-edge); forced-color-adjust: none; }
  input::-moz-color-swatch { border: 0; border-radius: var(--radius-sm); background: var(--swatch) !important; box-shadow: var(--ramp-edge); forced-color-adjust: none; }
</style>
