<script lang="ts">
  import { untrack } from 'svelte';
  import Dialog from 'ui/Dialog.svelte';
  import Icon from 'ui/Icon.svelte';
  import Segments from 'ui/Segments.svelte';
  import { RowOpener } from '../library/opener.svelte.js';
  import OpeningStatus from '../library/OpeningStatus.svelte';
  import type { Workspace } from '../workspace.svelte.js';
  import { tutorials as list, type Tutorial } from './steps.js';
  import type { Tutorials } from './tutorials.svelte.js';

  let { workspace, tutorials, onclose }: { workspace: Workspace; tutorials: Tutorials; onclose: () => void } = $props();
  const { library, opening: reader } = untrack(() => workspace);
  const id = $props.id();
  const opener = new RowOpener<Tutorial>();
  const total = list.length, done = $derived(tutorials.completed.size);
  const running = $derived(tutorials.current);
  // With no case open, a tutorial opens its own from the library.
  const unavailable = $derived(!workspace.session && !workspace.cases);
  const why = $derived(!unavailable || library.status === 'connecting' ? undefined : library.error || 'Needs the library.');
  /** The tutorial to take: the one running, else the first not yet finished. */
  const first = $derived(running?.tutorial ?? list.find(tutorial => !tutorials.completed.has(tutorial.id)) ?? list[0]);

  async function start(tutorial: Tutorial) {
    // The tutorial running goes on where it was.
    if (running?.tutorial === tutorial) { onclose(); return; }
    await opener.open(tutorial, signal => tutorials.start(tutorial, signal));
  }
</script>

{#snippet overall()}
  <p class="overall"><Segments count={total} filled={done} /><span>{done} of {total}</span><span class="sr-only"> complete</span></p>
{/snippet}

<Dialog label="Tutorials" closeLabel="Close tutorials" compact busy={reader.busy} titleControls={overall} {onclose}>
  <ol class="tutorials">
    {#each list as tutorial (tutorial.id)}
      {@const current = running?.tutorial === tutorial}
      {@const complete = tutorials.completed.has(tutorial.id)}
      <li>
        <!-- The dialog opens on the tutorial to take, not on its close button. -->
        <!-- svelte-ignore a11y_autofocus -->
        <button type="button" class="c-action" data-current={current || undefined} aria-busy={opener.row === tutorial}
          aria-describedby={`${id}-${tutorial.id}`} title={why} disabled={reader.busy || unavailable}
          autofocus={tutorial === first} onclick={() => void start(tutorial)}>
          <Icon name={tutorial.icon} /><span class="c-action__label">{tutorial.title}</span>
          {#if current}<small class="c-action__detail">{running!.at + 1} of {tutorial.steps.length}</small>
          {:else if complete}<span class="complete"><Icon name="check" /><span class="sr-only">Completed</span></span>
          {:else}<small class="c-action__detail">{tutorial.steps.length} steps</small>{/if}
        </button>
        <span class="sr-only" id={`${id}-${tutorial.id}`}>{tutorial.summary}</span>
      </li>
    {/each}
  </ol>
  {#if opener.row}<div class="status"><OpeningStatus opening={reader} /></div>{/if}
</Dialog>

<style>
  .overall {
    display: flex; align-items: center; gap: var(--spacing-sm); margin: 0 var(--spacing-sm) 0 auto;
    color: var(--color-text-3); font: var(--type-caption); font-variant-numeric: tabular-nums; white-space: nowrap;
  }
  .tutorials { display: grid; gap: var(--spacing-2xs); margin: 0; padding: var(--spacing-xs); list-style: none; }
  .complete { display: inline-flex; flex: none; margin-inline-start: auto; color: var(--color-primary-text); }
  .complete :global(svg) { width: var(--option-icon-size); height: var(--option-icon-size); }
  .status { padding-block-end: var(--spacing-md); }
</style>
