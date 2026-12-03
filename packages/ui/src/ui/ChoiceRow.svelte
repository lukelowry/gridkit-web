<script lang="ts">
  import Icon from './Icon.svelte';
  let { label, detail, selected, disabled = false, title, ariaLabel, onselect }: {
    label: string; detail?: string | undefined; selected: boolean; disabled?: boolean; title?: string; ariaLabel?: string; onselect: () => void;
  } = $props();
</script>
<button type="button" class="c-action" data-picker-choice aria-label={ariaLabel} aria-pressed={selected} {disabled} {title} onclick={onselect}>
  <Icon name="check" /><span class="c-action__label">{label}</span>{#if detail}<small class="c-action__detail">{detail}</small>{/if}
</button>
