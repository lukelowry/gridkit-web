<script lang="ts" generics="T">
  import { untrack, type Snippet } from 'svelte';
  import Dialog from './Dialog.svelte';
  import Icon from './Icon.svelte';
  import Notice from './Notice.svelte';
  import { errorMessage } from '@gridkit/workspace';
  import { reload, replaced } from './errors.js';

  let { load, children, dialog }: {
    load: () => Promise<T>;
    children: Snippet<[T]>;
    dialog?: { label: string; onclose: () => void };
  } = $props();
  let pending = $state.raw(untrack(() => load()));
  let retried = $state(false);
  function retry() {
    retried = true;
    pending = load();
  }
</script>

{#snippet recovery()}
  {#await retried || replaced() then canReload}
    {#if canReload}<button type="button" onclick={reload.run} title="Reloading closes the current case.">{reload.label}</button>{/if}
  {/await}
  <button type="button" class="primary" onclick={retry}>Try again</button>
{/snippet}

{#snippet feedback(failure?: { detail: string })}
  {#if dialog}
    <Dialog label={dialog.label} closeLabel={`Close ${dialog.label.toLowerCase()}`} compact
      footer={failure ? recovery : undefined} onclose={dialog.onclose}>
      <div class="load-message">
        {#if failure}
          <p role="alert">{dialog.label} could not be loaded.</p>
          {#if retried}<p>Reloading closes the current case.</p>{/if}
          {#if failure.detail}
            <details class="c-details">
              <summary><Icon name="chevron" />Error details</summary>
              <p>{failure.detail}</p>
            </details>
          {/if}
        {:else}<p role="status">Loading…</p>{/if}
      </div>
    </Dialog>
  {:else if failure}
    <Notice message={failure.detail || 'This panel could not be loaded.'} action={{ label: 'Try again', run: retry }} />
  {/if}
{/snippet}

{#await pending}
  {@render feedback()}
{:then module}
  {@render children(module)}
{:catch error}
  {@render feedback({ detail: errorMessage(error, '') })}
{/await}

<style>
  .load-message { display: grid; gap: var(--spacing-xs); padding: var(--spacing-md); overflow-wrap: anywhere; }
  .load-message p { margin: 0; }
  details { min-width: 0; color: var(--color-text-2); font: var(--type-compact); }
</style>
