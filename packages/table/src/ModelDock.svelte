<script lang="ts">
  import type { OpenCase, Views } from 'case';
  import type { ComponentProps } from 'svelte';
  import { mark } from 'ui';
  import DockPanel from 'ui/DockPanel.svelte';
  import IconButton from 'ui/IconButton.svelte';
  import SearchField from 'ui/SearchField.svelte';
  import ClassPicker from './ClassPicker.svelte';
  import ElementTable from './ElementTable.svelte';
  import TableColumns from './TableColumns.svelte';
  import type { Tables } from './tables.svelte.js';

  let { opened, tables, views, onopen, onmenu, collapsed = $bindable(false), ...dock }: {
    opened: OpenCase; tables: Tables; views: Views; collapsed?: boolean;
  } & Pick<ComponentProps<typeof ElementTable>, 'onopen' | 'onmenu'>
    & Pick<ComponentProps<typeof DockPanel>, 'side' | 'movable' | 'onmove' | 'onclose'> = $props();
  let table = $state<ElementTable>(), matches = $state(0);
  /** Whether the class listed has a state to show. Every class together shows no more than names. */
  const stated = $derived(!!views.target && views.listing(views.target).includes('state'));
  /** From when it is first on screen, the table stays, with where it was scrolled to. */
  let mounted = $state(false);
  $effect.pre(() => { mounted ||= tables.shown; });
  export function focus() { table?.focus(); }
</script>

<DockPanel {...dock} label="Model" bind:collapsed>
  <div class="c-toolbar">
    <div class="c-toolbar__group" role="group" aria-label="Table controls">
      <div class="tables" role="group" aria-label="Table">
        <IconButton label="Parameters" icon="parameters" aria-pressed={views.table === 'parameters'} onclick={() => { views.table = 'parameters'; }} />
        <IconButton label="State" icon="state" aria-pressed={views.table === 'state'} disabled={!stated} {@attach mark('table:state')}
          onclick={() => { views.table = 'state'; }} />
      </div>
      <ClassPicker classes={opened.classes} bind:value={views.tableClass} />
      <TableColumns columns={tables.columns} ontoggle={tables.toggle} onmove={tables.move} onreset={tables.reset} />
    </div>
    <SearchField label="Search elements" aria-controls="case-elements" bind:value={views.query} onkeydown={event => {
      if (event.isComposing) return;
      if (event.key === 'Escape') { event.preventDefault(); views.query = ''; }
      if (event.key === 'ArrowDown' || event.key === 'Enter') { event.preventDefault(); focus(); }
    }}>
      {#snippet trailing()}
        {#if views.query.trim()}<output class="match-count">{matches.toLocaleString()} <span class="sr-only">{matches === 1 ? 'match' : 'matches'}</span></output>{/if}
      {/snippet}
    </SearchField>
  </div>
  {#if mounted}
    <ElementTable bind:this={table} document={opened.document} {tables} {views} {onopen} {onmenu} onresults={total => { matches = total; }} />
  {/if}
</DockPanel>

<style>
  /* The search has its own row where what is typed would not show beside the rest. */
  .c-toolbar { flex-wrap: wrap; }
  .c-toolbar > :global(.search-field) { flex: 1 0 9rem; }
  /* Its first icon, not its first button, starts where what is under it does. */
  .tables { display: flex; flex: none; gap: var(--spacing-2xs); margin-inline: calc(-1 * var(--spacing-sm)) var(--spacing-xs); }
  .match-count { flex: none; color: var(--color-text-3); font: var(--type-caption); white-space: nowrap; }
</style>
