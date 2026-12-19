<script lang="ts">
  import { onDestroy } from 'svelte';
  import { errorMessage } from 'workspace';
  import { getWorkspace } from '../context.js';
  import Dialog from '../ui/Dialog.svelte';

  const { solvers, dialogs } = getWorkspace();
  const onclose = () => dialogs.close('solver');
  const form = $props.id();
  const life = new AbortController();
  onDestroy(() => life.abort());
  let name = $state(''), address = $state(''), error = $state('');
  const busy = $derived(solvers.adding);

  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    error = '';
    try {
      await solvers.add(name, address, life.signal);
      onclose();
    } catch (cause) {
      if (!life.signal.aborted) error = errorMessage(cause);
    }
  }
</script>

<Dialog label="Add solver" compact {busy} {onclose}>
  <form id={form} onsubmit={add} class="c-scroll-region">
    <label>Solver URL<input required type="url" autocapitalize="off" placeholder="Paste the solver URL" spellcheck="false"
      bind:value={address} disabled={busy} /></label>
    <label>Name<input maxlength="48" placeholder="Use the engine name" bind:value={name} disabled={busy} /></label>
    {#if busy && address.includes('/api/connect/')}
      <p role="status">Type <code>y</code> or <code>yes</code> in the gconnect terminal and press Enter within 90 seconds.</p>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
  </form>
  {#snippet footer()}
    <button type="button" onclick={onclose}>Cancel</button>
    <button class="primary" type="submit" {form} disabled={solvers.disabled}>
      {busy ? 'Connecting…' : 'Add solver'}
    </button>
  {/snippet}
</Dialog>

<style>
  form, label { display: grid; gap: var(--spacing-xs); grid-template-columns: minmax(0, 1fr); }
  form { gap: var(--spacing-md); padding: var(--spacing-md); overflow-wrap: anywhere; }
  input { min-width: 0; }
  p { margin: 0; }
</style>
