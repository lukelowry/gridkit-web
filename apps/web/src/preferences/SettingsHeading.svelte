<script lang="ts">
  import IconButton from '../ui/IconButton.svelte';

  let { label, id, resetLabel, disabled, onreset }: {
    label: string; id?: string; resetLabel?: string; disabled?: boolean; onreset?: (heading: HTMLElement) => void;
  } = $props();
  let heading: HTMLElement;
</script>

<div class="settings-heading">
  <h3 {id} tabindex="-1" bind:this={heading}>{label}</h3>
  {#if resetLabel && onreset}
    <IconButton class="reset" label={resetLabel} icon="undo" {disabled} onclick={() => onreset?.(heading)} />
  {/if}
</div>
