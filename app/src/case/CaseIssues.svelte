<script lang="ts">
  import { elementLabel } from 'case';
  import type { CaseDocument, CaseIssue, ElementRef } from 'formats';
  import Dialog from 'ui/Dialog.svelte';

  let { document, issues, onopen, ondownload, onclose }: {
    document: CaseDocument; issues: readonly CaseIssue[];
    /** Shows an element, or what is unfinished of the case itself. */
    onopen: (ref: ElementRef | null) => void; ondownload: () => void; onclose: () => void;
  } = $props();
  const elements = $derived.by(() => {
    const groups = new Map<string, { ref: ElementRef | null; label: string; messages: Set<string> }>();
    for (const issue of issues) {
      const row = issue.ref && document.get(issue.ref);
      const key = issue.ref?.id ?? 'case';
      let group = groups.get(key);
      if (!group) {
        group = { ref: issue.ref, label: row ? elementLabel(row) : issue.ref?.id ?? 'Case information', messages: new Set() };
        groups.set(key, group);
      }
      group.messages.add(issue.message);
    }
    return [...groups.values()];
  });
</script>

<Dialog label="Needs attention" closeLabel="Close case issues" {onclose}>
  <div class="issues">
    <ul>
      {#each elements as element (element.ref?.id ?? 'case')}
        <li><button type="button" onclick={() => { onclose(); onopen(element.ref); }} aria-label={`View ${element.label}`}>
          <strong>{element.label}</strong>
          {#each [...element.messages] as message (message)}<span>{message}</span>{/each}
        </button></li>
      {/each}
    </ul>
  </div>
  {#snippet footer()}
    <button type="button" onclick={onclose}>Close</button>
    <button type="button" onclick={() => { onclose(); ondownload(); }}>Download unfinished case</button>
  {/snippet}
</Dialog>

<style>
  .issues { overflow: auto; padding: var(--spacing-lg); font: var(--type-compact); }
  ul { padding: 0; margin: 0; list-style: none; }
  li { border-bottom: 1px solid var(--color-divider); }
  li button { display: grid; gap: var(--spacing-xs); width: 100%; padding: var(--spacing-md) var(--spacing-sm); text-align: left; }
  span { color: var(--color-text-2); }
</style>
