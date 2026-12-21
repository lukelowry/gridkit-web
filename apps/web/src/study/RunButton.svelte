<script lang="ts">
  import { getSession } from '../context.js';
  import IconButton from '../ui/IconButton.svelte';
  import { tutorial } from '../ui/tutorial.js';
  const session = getSession(), { simulation } = session;
  const busy = $derived(simulation.busy);
  /** Why no run can start, while none is running. */
  const blocker = $derived(busy ? '' : session.runBlocker);
  const description = $props.id();
</script>
<IconButton label={busy ? 'Stop simulation' : 'Run simulation'} icon={busy ? 'stop' : 'play'}
  title={blocker || undefined} disabled={!!blocker} aria-describedby={blocker ? description : undefined}
  onclick={() => { if (busy) simulation.cancel(); else session.runStudy(); }} {@attach !busy && tutorial('run')} />
<span class="sr-only" id={description} role="status">{blocker}</span>
