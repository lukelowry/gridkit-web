<script lang="ts">
  import { onDestroy } from 'svelte';
  import { errorMessage } from 'workspace';
  import { getWorkspace } from '../context.js';
  import Dialog from '../ui/Dialog.svelte';

  let { onclose }: { onclose(): void } = $props();
  const { solvers } = getWorkspace();
  const form = $props.id();
  const life = new AbortController();
  onDestroy(() => life.abort());
  let name = $state(''), address = $state(''), error = $state('');

  async function add(event: SubmitEvent) {
    event.preventDefault();
    error = '';
    try {
      await solvers.add(name, address, life.signal);
      onclose();
    } catch (cause) {
      if (!life.signal.aborted) error = errorMessage(cause);
    }
  }
</script>

<Dialog label="Add solver" compact busy={solvers.switching} {onclose}>
  <form id={form} onsubmit={add} class="c-scroll-region">
    <label>Name<input required maxlength="48" bind:value={name} disabled={solvers.switching} /></label>
    <label>Solver URL<input required type="url" placeholder="https://solver.example.org/" spellcheck="false"
      bind:value={address} disabled={solvers.switching} /></label>
    <p>Only add a solver you trust with your case, state and study files.</p>
    {#if error}<p role="alert">{error}</p>{/if}
    {#if solvers.added.length}
      <h3>Added this session</h3>
      {#each solvers.added as choice (choice.address)}
        <div>
          <span>{choice.name}<small>{choice.address}</small></span>
          <button type="button" disabled={solvers.switching || choice === solvers.selected}
            aria-label={`Remove ${choice.name}`} onclick={() => solvers.remove(choice)}>Remove</button>
        </div>
      {/each}
    {/if}
  </form>
  {#snippet footer()}
    <button type="button" onclick={onclose}>Cancel</button>
    <button class="primary" type="submit" {form} disabled={solvers.disabled}>
      {solvers.switching ? 'Connecting…' : 'Add and select'}
    </button>
  {/snippet}
</Dialog>

<style>
  form, label { display: grid; gap: var(--spacing-xs); grid-template-columns: minmax(0, 1fr); }
  form { gap: var(--spacing-md); padding: var(--spacing-md); overflow-wrap: anywhere; }
  input { min-width: 0; }
  div { display: flex; justify-content: space-between; align-items: center; gap: var(--spacing-sm); }
  p, h3 { margin: 0; }
  small { display: block; color: var(--color-text-3); }
</style>
