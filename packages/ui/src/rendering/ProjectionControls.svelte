<script lang="ts">
  import Icon from '../ui/Icon.svelte';
  let { globe, pitch, earth, ready, onproject }: {
    globe: boolean; pitch: number; earth: boolean; ready: boolean;
    onproject: (projection: 'flat' | 'tilt' | 'globe') => void;
  } = $props();
</script>

<button class="c-icon-btn" aria-label="Flat" title="Flat; select again to fit" aria-pressed={!globe && pitch < 1} disabled={!ready} onclick={() => onproject('flat')}><Icon name="projection-flat" /></button>
<button class="c-icon-btn" aria-label="Tilt" title="Tilt; select again to fit" aria-pressed={!globe && pitch >= 1} disabled={!ready} onclick={() => onproject('tilt')}><Icon name="projection-tilt" /></button>
<!-- Without coordinates, Globe stays focusable so its tooltip can say why. -->
<button class="c-icon-btn" aria-label="Globe" title={earth ? 'Globe; select again to fit' : 'Globe needs geographic bus coordinates'}
  aria-pressed={globe} aria-disabled={!earth || undefined} disabled={!ready} onclick={() => onproject('globe')}><Icon name="projection-globe" /></button>

<style>
  [aria-disabled="true"] { color: var(--color-text-3); cursor: default; }
</style>
