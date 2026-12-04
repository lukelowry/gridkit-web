<script lang="ts">
  import type { CaseSession } from './session.svelte.js';
  import type { RunSession } from '../simulation/run.svelte.js';
  import { saveArtifact, saveStudy } from '../simulation/downloads.js';
  import { errorMessage } from '../ui/errors.js';
  import { notify } from '../ui/toasts.svelte.js';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';

  let { name, next, warnings, session, run, invalid, answer }: {
    name: string; next: string | undefined; warnings: readonly string[]; session: CaseSession;
    run: RunSession | null; invalid: boolean; answer: (leave: boolean) => void;
  } = $props();
  let saving = $state(false);
  const results = $derived(run?.artifacts.find(file => file.name === 'results'));
  async function keep(write: () => unknown) {
    saving = true;
    try { await write(); }
    catch (cause) { notify(errorMessage(cause)); }
    finally { saving = false; }
  }
</script>

<Dialog label={next ? `Open “${next}”?` : `Close “${name}”?`} compact inlineNotices busy={saving} onclose={() => { if (!saving) answer(false); }}>
  <div class="case-warnings">
    {#each warnings as warning (warning)}<p>{warning}</p>{/each}
    {#if session.settingsChanged && !invalid}
      <button class="c-action" disabled={saving} onclick={() => keep(() => saveStudy(session.study, session.file, session.state))}><Icon name="download" />Download solver settings</button>
    {/if}
    {#if results}
      {@const file = results}
      <button class="c-action" disabled={saving} onclick={() => keep(() => saveArtifact(file))}><Icon name="download" />Download results</button>
    {/if}
  </div>
  {#snippet footer()}
    <button type="button" disabled={saving} onclick={() => answer(false)}>Keep case open</button>
    <button type="button" class="primary" disabled={saving} onclick={() => answer(true)}>{next ? 'Open case' : 'Close case'}</button>
  {/snippet}
</Dialog>
<style>
  .case-warnings { display: grid; gap: var(--spacing-xs); padding: var(--spacing-md); }
  .case-warnings p { margin: 0; }
</style>
