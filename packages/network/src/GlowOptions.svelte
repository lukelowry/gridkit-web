<script lang="ts">
  import ColorInput from 'ui/ColorInput.svelte';
  import PropertyRow from 'ui/PropertyRow.svelte';
  import { changed, type Change, type GlowStyle } from './styles.js';
  import ValueInput from './ValueInput.svelte';
  import { parse } from './values.js';

  let { glow, name, color, onchange }: {
    glow: GlowStyle | undefined;
    /** What glows, and what it draws in, which an untinted glow takes. */
    name: string; color: string;
    onchange: (glow: GlowStyle | undefined) => void;
  } = $props();
  const id = $props.id();
  const change = (next: Change<GlowStyle>) => { if (glow) onchange(changed(glow, next)); };
</script>

<PropertyRow label="Glow"><input type="checkbox" checked={!!glow}
  onchange={({ currentTarget }) => onchange(currentTarget.checked ? { radius: 8 } : undefined)} /></PropertyRow>
{#if glow}
  <!-- Kept in range as the numbered settings are. -->
  <PropertyRow label="Glow radius"><span class="c-field"><input aria-label="Glow radius" type="number" min="0" max="64" step="any" value={glow.radius}
    onchange={({ currentTarget: input }) => {
      const radius = Number.isFinite(input.valueAsNumber) ? Math.min(64, Math.max(0, input.valueAsNumber)) : glow.radius;
      input.value = String(radius);
      change({ radius });
    }} /><span class="c-field__suffix">px</span></span></PropertyRow>
  <PropertyRow label="Glow opacity"><ValueInput label="Glow opacity" parse={parse.fraction} placeholder="0.25" value={glow.opacity}
    onchange={opacity => change({ opacity })} /></PropertyRow>
  <PropertyRow label="Glow tint" {id}><ColorInput {id} label="Glow tint" unset={color} placeholder={name + ' color'} value={glow.color}
    onchange={color => change({ color })} /></PropertyRow>
{/if}
