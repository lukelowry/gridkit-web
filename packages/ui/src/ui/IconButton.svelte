<script lang="ts">
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import type { IconName } from '@gridkit/workspace';

  let { label, icon, title = label, ...button }: Omit<HTMLButtonAttributes, 'children'> & {
    label: string; icon: IconName;
  } = $props();
</script>

<button type="button" {...button} class={['c-icon-btn', button.class]} aria-label={label} {title}><Icon name={icon} /></button>
