<script lang="ts">
  import { mark } from 'ui';
  import Icon from 'ui/Icon.svelte';

  /** `blocker` is why no run can start. */
  let { busy, blocker, onrun, onstop }: { busy: boolean; blocker: string; onrun: () => void; onstop: () => void } = $props();
  const why = $derived(busy ? '' : blocker);
  const description = $props.id();
</script>
<button type="button" class={busy ? 'stop' : 'primary'} aria-label={busy ? 'Stop simulation' : 'Run simulation'}
  title={why || undefined} disabled={!!why} aria-describedby={why ? description : undefined}
  onclick={busy ? onstop : onrun} {@attach !busy && mark('run')}><Icon name={busy ? 'stop' : 'play'} />{busy ? 'Stop' : 'Run'}</button>
<span class="sr-only" id={description} role="status">{why}</span>

<style>
  button { display: inline-flex; flex: none; align-items: center; justify-content: center; gap: var(--spacing-xs); min-width: 5.5rem; font: var(--type-label); }
  .stop { border-color: var(--color-control-border); }
</style>
