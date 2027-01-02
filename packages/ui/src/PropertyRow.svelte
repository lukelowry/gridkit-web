<script lang="ts">
  import type { Snippet } from 'svelte';

  let { label, unit, title, id, children }: {
    label: string; unit?: string | undefined; title?: string;
    /** Its control's, where that is not the first in the row or is described by the unit. */
    id?: string; children: Snippet;
  } = $props();
</script>

<!-- The whole row is the label, so a press anywhere along it reaches its control. -->
<label class="property-row" for={id}>
  <span class="property-label" {title}>{label}{#if unit}<span class="field-unit" id={id && id + '-unit'}>{unit}</span>{/if}</span>
  <span class="property-control">{@render children()}</span>
</label>
