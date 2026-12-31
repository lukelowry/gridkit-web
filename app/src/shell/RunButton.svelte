<script lang="ts">
  import IconButton from 'ui/IconButton.svelte';
  import { mark } from 'ui';

  /** `blocker` is why no run can start. */
  let { busy, blocker, onrun, onstop }: { busy: boolean; blocker: string; onrun: () => void; onstop: () => void } = $props();
  const why = $derived(busy ? '' : blocker);
  const description = $props.id();
</script>
<IconButton label={busy ? 'Stop simulation' : 'Run simulation'} icon={busy ? 'stop' : 'play'}
  title={why || undefined} disabled={!!why} aria-describedby={why ? description : undefined}
  onclick={busy ? onstop : onrun} {@attach !busy && mark('run')} />
<span class="sr-only" id={description} role="status">{why}</span>
