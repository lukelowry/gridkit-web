<script lang="ts">
  import type { Attachment } from 'svelte/attachments';
  import Icon from './Icon.svelte';
  import type { IconName } from './icons.js';
  // A choice drawn by its own icon shows it always; any other shows a check once chosen. One that cannot be chosen stays
  // focusable, so its title can say why. What is attached to it is attached to its button.
  let { label, detail, icon, selected, disabled = false, title, ariaLabel, onselect, ...attached }: {
    label: string; detail?: string | undefined; icon?: IconName; selected: boolean; disabled?: boolean; title?: string | undefined; ariaLabel?: string;
    onselect: () => void; [key: symbol]: Attachment<HTMLButtonElement> | false | undefined;
  } = $props();
</script>
<button {...attached} type="button" class="c-action" data-picker-choice data-icon={icon ? '' : undefined} aria-label={ariaLabel} aria-pressed={selected}
  aria-disabled={disabled || undefined} {title} onclick={() => { if (!disabled) onselect(); }}>
  <Icon name={icon ?? 'check'} /><span class="c-action__label">{label}</span>{#if detail}<small class="c-action__detail">{detail}</small>{/if}
</button>
