<script lang="ts">
  import { changed, type Change, type GlowStyle } from './styles.js';
  import ValueInput from './ValueInput.svelte';
  import { parse } from './values.js';

  let { glow, onchange }: { glow: GlowStyle | undefined; onchange: (glow: GlowStyle | undefined) => void } = $props();
  const change = (next: Change<GlowStyle>) => { if (glow) onchange(changed(glow, next)); };
</script>

<label class="property-row">Glow <input type="checkbox" checked={!!glow}
  onchange={({ currentTarget }) => onchange(currentTarget.checked ? { radius: 8 } : undefined)} /></label>
{#if glow}
  <!-- Kept in range as the numbered settings are. -->
  <label class="property-row">Glow radius <span class="c-field"><input aria-label="Glow radius" type="number" min="0" max="64" step="any" value={glow.radius}
    onchange={({ currentTarget: input }) => {
      const radius = Number.isFinite(input.valueAsNumber) ? Math.min(64, Math.max(0, input.valueAsNumber)) : glow.radius;
      input.value = String(radius);
      change({ radius });
    }} /><span class="c-field__suffix">px</span></span></label>
  <div class="property-row"><span>Glow opacity</span><ValueInput label="Glow opacity" parse={parse.fraction} placeholder="0.25" value={glow.opacity}
    onchange={opacity => change({ opacity })} /></div>
  <div class="property-row"><span>Glow tint</span><ValueInput label="Glow tint" parse={parse.color} placeholder="Row color" value={glow.color}
    onchange={color => change({ color })} /></div>
{/if}
