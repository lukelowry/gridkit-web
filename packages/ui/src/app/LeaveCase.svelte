<script lang="ts">
  import type { CaseSession } from './session.svelte.js';
  import type { RunSession } from '../simulation/run.svelte.js';
  import { download, solverDownload } from './downloads.js';
  import Dialog from '../ui/Dialog.svelte';
  import Icon from '../ui/Icon.svelte';

  let { name, next, warnings, session, run, invalid, answer }: {
    name: string; next: string | undefined; warnings: readonly string[]; session: CaseSession;
    run: RunSession | null; invalid: boolean; answer: (leave: boolean) => void;
  } = $props();
  let saving = $state(false);
  const results = $derived(run?.artifacts.find(file => file.name === 'results'));
  async function keep(downloading: Promise<void>) {
    saving = true;
    try { await downloading; } finally { saving = false; }
  }
</script>

<Dialog label={next ? `Open “${next}”?` : `Close “${name}”?`} compact inlineNotices busy={saving} onclose={() => { if (!saving) answer(false); }}>
  <div class="case-warnings">
    {#each warnings as warning (warning)}<p>{warning}</p>{/each}
    {#if session.settingsChanged && !invalid}
      <button class="c-action" disabled={saving} onclick={() => keep(download(solverDownload(session), 'Solver settings'))}><Icon name="download" />Download solver settings</button>
    {/if}
    {#if results}
      {@const file = results}
      <button class="c-action" disabled={saving} onclick={() => keep(download(file, 'Results'))}><Icon name="download" />Download results</button>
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
